import type { Context } from 'hono';
import { Hono } from 'hono';

import {
  AgentDefault,
  EnergyCapsUpdate,
  EnergyLimits,
  EnergyPreferenceUpdate,
  EnergyReminderRequest,
} from '@ogm/contracts';
import { authorize } from '@ogm/policy';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { listCurrentGameEditorGames } from '../games/authorize.js';
import { adminResources, memberResources } from './contexts.js';
import { AIUR_OFF, aiurOff, refuseAiurOff } from '../app/aiur-switch.js';
import { agentOptions, offered, readAgentDefault, writeAgentDefault } from './agent-defaults.js';
import { agentPriority, agentRoutesOff } from './agent-routes.js';
import { scheduleEnergyReminder } from './reminders.js';
import { readHistory } from './samples.js';
import { readEnergySnapshot } from './source.js';
import { readPreference, writeCaps, writeLimits, writePreference } from './store.js';
import { adminView, playerView, withoutLogins } from './view.js';
import { weeklyJobs } from '../budget/weekly-jobs.js';

function snapshot(c: Context<ApiBindings>) {
  const { db, config, registry } = c.get('deps');
  return readEnergySnapshot(
    { db, zone: config.resetZoneDefault, readings: registry.energyReadings, netlifyLog: registry.energyNetlifyLog },
    new Date(),
  );
}

async function admin(c: Context<ApiBindings>, userId: string) {
  const { db } = c.get('deps');
  const now = new Date();
  return adminView(await snapshot(c), readPreference(db, userId), readHistory(db, now));
}

async function creatorView(c: Context<ApiBindings>, userId: string, preference: Parameters<typeof playerView>[1]) {
  const deps = c.get('deps');
  const weekly = weeklyJobs(deps.db, userId, new Date(), deps.config.resetZoneDefault);
  const view = playerView(withoutLogins(await snapshot(c)), preference);
  const remaining = weekly.remaining;
  return {
    ...view,
    weeklyJobs: {
      newGames: { limit: weekly.limits.newGames, remaining: remaining.newGames },
      edits: { limit: weekly.limits.edits, remaining: weekly.remaining.edits },
      resetsAt: weekly.resetsAt,
    },
  };
}

// Energy limits are instance-wide, so only a platform admin may read costs or set them.
function platformAdmin(c: Context<ApiBindings>) {
  const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
  requireAuthorization(authorize(actor, 'admin.budget.set'));
  return actor;
}

const listedBy = (deps: Parameters<typeof aiurOff>[0]) => (aiurOff(deps) ? { source: 'host' as const } : {});

const routes = new Hono<ApiBindings>()
  .get('/', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    return c.json(await creatorView(c, actor.userId, readPreference(c.get('deps').db, actor.userId)));
  })
  // Resources from game select and from admin (#3050): usage shares by game, player and asset use.
  .get('/resources', async (c) => {
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const now = new Date();
    const readings = (await deps.registry.energyReadings?.read(now)) ?? [];
    c.header('Cache-Control', 'private, no-store');
    const viewer = { principal, headers: c.req.raw.headers };
    return c.json(await memberResources(deps, viewer, readings, now, listCurrentGameEditorGames(deps, principal)));
  })
  .get('/resources/admin', async (c) => {
    platformAdmin(c);
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    const now = new Date();
    const readings = (await deps.registry.energyReadings?.read(now)) ?? [];
    c.header('Cache-Control', 'private, no-store');
    return c.json(await adminResources(deps, { principal, headers: c.req.raw.headers }, readings, now));
  })
  .put('/preference', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const { preference } = await parseBody(c, EnergyPreferenceUpdate);
    const { db } = c.get('deps');
    writePreference(db, actor.userId, preference, new Date());
    return c.json(await creatorView(c, actor.userId, preference));
  })
  .get('/admin', async (c) => {
    const actor = platformAdmin(c);
    return c.json(await admin(c, actor.userId));
  })
  .put('/admin/limits', async (c) => {
    const actor = platformAdmin(c);
    const limits = await parseBody(c, EnergyLimits);
    const { db } = c.get('deps');
    writeLimits(db, limits, new Date());
    return c.json(await admin(c, actor.userId));
  })
  // OGM's own caps only: an aiur cap or provider window id fails validation (aiur owns those).
  .put('/admin/caps', async (c) => {
    const actor = platformAdmin(c);
    const caps = await parseBody(c, EnergyCapsUpdate);
    writeCaps(c.get('deps').db, caps, new Date());
    return c.json(await admin(c, actor.userId));
  })
  // The model, class and effort a creator's new tickets run on (#2158), with what aiur's config offers.
  .get('/agent-defaults', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const deps = c.get('deps');
    c.header('Cache-Control', 'private, no-store');
    const value = readAgentDefault(deps.db, actor.userId);
    // Nothing lists the model routes, so the web hides the row.
    if (agentRoutesOff(deps)) return c.json({ value, options: null, ...AIUR_OFF });
    return c.json({ value, options: await agentOptions(deps), ...listedBy(deps) });
  })
  .put('/agent-defaults', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const value = await parseBody(c, AgentDefault);
    const deps = c.get('deps');
    if (agentRoutesOff(deps)) refuseAiurOff(deps);
    const options = await agentOptions(deps);
    if (options === null) throw new HttpError(503, 'model_routes_unavailable');
    if (!offered(options, value)) throw new HttpError(422, 'model_not_offered');
    writeAgentDefault(deps.db, actor.userId, value, new Date());
    return c.json({ value, options, ...listedBy(deps) });
  })
  // The order work picks its model in, for admins: it names host logins and plan costs (#2158).
  .get('/agent-priority', async (c) => {
    platformAdmin(c);
    c.header('Cache-Control', 'private, no-store');
    return c.json(await agentPriority(c.get('deps'), await snapshot(c)));
  })
  // Remind me on the Limit reached sheet (#2255): one inbox and push notice at the reset the refusal named.
  .post('/reminders', async (c) => {
    const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
    const reminder = await parseBody(c, EnergyReminderRequest);
    const result = scheduleEnergyReminder(c.get('deps').db, actor.userId, reminder, new Date());
    if (result === 'out_of_range') throw new HttpError(422, 'reminder_out_of_range');
    if (result === 'too_many') throw new HttpError(429, 'too_many_reminders');
    return c.body(null, 204);
  });

export default routes;
