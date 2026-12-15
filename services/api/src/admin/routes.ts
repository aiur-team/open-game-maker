import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';

import type { Context } from 'hono';
import { Hono } from 'hono';
import { invalidateArtifactGrants } from '../artifacts/session-grants.js';
import { z } from 'zod';

import { daemonPaths, unitName } from '@ogm/builder';
import { schema } from '@ogm/db';
import { authorize, type Action, type Actor } from '@ogm/policy';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { parseBody, parseQuery } from '../app/validate.js';
import { markOpened } from '../auth/mail-admin-inbox.js';
import { qaUserIds, withoutQaInvitations } from '../auth/qa-accounts.js';
import { allowanceRemaining } from '../budget/allowance.js';
import { BUDGET_SETTINGS_ID, getBudgetSettings } from '../budget/settings.js';
import { findGame, findVisibleGame, gameResponse, listsGame } from '../games/games.js';
import { registerExistingGame } from '../games/register.js';
import { invitationResponse } from '../invites/invites.js';
import { budgetAccount, budgetAccounts, budgetDefaults, budgetOverview } from '../budget/accounts.js';
import { mailRecipients } from './emails.js';
import { instanceBuilds } from './builds.js';
import { readIntake } from './intake-status.js';
import {
  FlagGameAbuseBody,
  type GameAbuseFlag,
  PatchSettingsBody,
  PutAllowanceBody,
  RegisterGameBody,
} from './shapes.js';

export const prefix = '/api/v1/admin';

const flag = z.enum(['0', '1']).optional();
const mailFields = {
  id: schema.mailOutbox.id,
  to: schema.mailOutbox.to,
  subject: schema.mailOutbox.subject,
  text: schema.mailOutbox.text,
  createdAt: schema.mailOutbox.createdAt,
  openedAt: schema.mailOutbox.openedAt,
};

function mailToRecipient(recipients: string[]) {
  return inArray(sql`lower(${schema.mailOutbox.to})`, recipients);
}

// Without an `ownerId`, `game.delist` is admin-only, so a game's owner cannot relist what an admin delisted.
function admin(c: Context<ApiBindings>, action: Action): Actor {
  const actor = actorFromPrincipal(requirePrincipal(c, ['user']));
  requireAuthorization(authorize(actor, action));
  // The browser's session state can lag behind the credentials sent with this request.
  const expectedUserId = c.req.header('x-ogm-expected-user-id');
  if (expectedUserId !== undefined && expectedUserId !== actor.userId) {
    throw new HttpError(409, 'admin_account_changed');
  }
  return actor;
}

/* Admin > Games lists every game to a platform admin, so its row actions must reach them too. */
function oversightGame(db: Parameters<typeof findGame>[0], actor: Actor, id: string) {
  return actor.platformRole !== 'none' ? findGame(db, id) : findVisibleGame(db, id, actor);
}

function allowanceResponse(c: Context<ApiBindings>, userId: string) {
  const deps = c.get('deps');
  return { userId, ...allowanceRemaining({ db: deps.db, userId, now: new Date(), defaults: budgetDefaults(deps) }) };
}

function budgetChanged(c: Context<ApiBindings>, userIds: string[]): void {
  for (const userId of userIds) c.get('deps').events.emit('budget.changed', { userId });
}

const routes = new Hono<ApiBindings>()
  // Every play and room invitation on the instance; any admin may revoke one.
  .get('/invites', (c) => {
    admin(c, 'admin.members.manage');
    const invitations = c
      .get('deps')
      .db.select()
      .from(schema.invitations)
      .orderBy(desc(schema.invitations.createdAt))
      .all();
    return c.json({ invitations: withoutQaInvitations(c.get('deps').db, invitations).map(invitationResponse) });
  })
  .delete('/invites/:id', (c) => {
    admin(c, 'admin.members.manage');
    const { db } = c.get('deps');
    const found = eq(schema.invitations.id, c.req.param('id'));
    if (!db.select({ id: schema.invitations.id }).from(schema.invitations).where(found).get()) {
      throw new HttpError(404, 'invite_not_found');
    }
    db.update(schema.invitations)
      .set({ revokedAt: new Date().toISOString() })
      .where(and(found, isNull(schema.invitations.revokedAt)))
      .run();
    return c.body(null, 204);
  })
  .get('/settings', (c) => {
    admin(c, 'admin.settings.set');
    const deps = c.get('deps');
    return c.json(getBudgetSettings(deps.db, budgetDefaults(deps)));
  })
  .patch('/settings', async (c) => {
    admin(c, 'admin.settings.set');
    const deps = c.get('deps');
    const body = await parseBody(c, PatchSettingsBody);
    const current = getBudgetSettings(deps.db, budgetDefaults(deps));
    const stored = deps.db
      .select({ platformCapMicroUsd: schema.budgetSettings.platformCapMicroUsd })
      .from(schema.budgetSettings)
      .where(eq(schema.budgetSettings.id, BUDGET_SETTINGS_ID))
      .get();
    const row = {
      id: BUDGET_SETTINGS_ID,
      resetZone: body.resetZone ?? current.resetZone,
      unitLabel: body.unitLabel ?? current.unitLabel,
      microUsdPerUnit: body.microUsdPerUnit ?? current.microUsdPerUnit,
      // An unset cap follows the accounts' allowances; only an explicit value pins it.
      platformCapMicroUsd: body.platformCapMicroUsd ?? stored?.platformCapMicroUsd ?? null,
      slotsNewGame: body.slots?.new_game ?? current.slots.new_game,
      slotsEdit: body.slots?.edit ?? current.slots.edit,
      hardCapMultiplier: current.hardCapMultiplier,
    };
    deps.db
      .insert(schema.budgetSettings)
      .values(row)
      .onConflictDoUpdate({ target: schema.budgetSettings.id, set: row })
      .run();
    budgetChanged(
      c,
      budgetAccounts(deps, new Date()).map((account) => account.userId),
    );
    return c.json(getBudgetSettings(deps.db, budgetDefaults(deps)));
  })
  .get('/allowances', (c) => {
    admin(c, 'admin.budget.set');
    const accounts = budgetAccounts(c.get('deps'), new Date());
    return c.json({ allowances: accounts.map((account) => allowanceResponse(c, account.userId)) });
  })
  .put('/allowances/:userId', async (c) => {
    admin(c, 'admin.budget.set');
    const deps = c.get('deps');
    const target = budgetAccount(deps, c.req.param('userId'));
    if (!target) throw new HttpError(404, 'account_not_found');
    const body = await parseBody(c, PutAllowanceBody);
    deps.db
      .insert(schema.allowances)
      .values({ userId: target.userId, dailyMicroUsd: body.dailyMicroUsd })
      .onConflictDoUpdate({ target: schema.allowances.userId, set: { dailyMicroUsd: body.dailyMicroUsd } })
      .run();
    budgetChanged(c, [target.userId]);
    return c.json(allowanceResponse(c, target.userId));
  })
  .get('/budget', async (c) => {
    admin(c, 'admin.budget.set');
    return c.json(budgetOverview(c.get('deps'), new Date()));
  })
  .get('/games', (c) => {
    const listed = listsGame(admin(c, 'game.delist'));
    const query = parseQuery(c, z.object({ includeDelisted: flag }));
    const games = c
      .get('deps')
      .db.select({
        game: schema.games,
        publishedReleaseId: schema.releases.id,
        publishedVersion: schema.releases.version,
      })
      .from(schema.games)
      .leftJoin(
        schema.releases,
        and(eq(schema.releases.id, schema.games.publishedReleaseId), eq(schema.releases.gameId, schema.games.id)),
      )
      .where(query.includeDelisted === '1' ? undefined : isNull(schema.games.delistedAt))
      .orderBy(desc(schema.games.createdAt))
      .all();
    return c.json({
      games: games
        .filter(({ game }) => listed(game))
        .map(({ game, publishedReleaseId, publishedVersion }) => ({
          ...gameResponse(game),
          publishedReleaseId,
          publishedVersion,
        })),
    });
  })
  .get('/games/:id/early-access', (c) => {
    admin(c, 'admin.members.manage');
    const db = c.get('deps').db;
    const game = findGame(db, c.req.param('id'));
    const qa = qaUserIds(db);
    return c.json({
      userIds: db
        .select({ userId: schema.gameEarlyAccess.userId })
        .from(schema.gameEarlyAccess)
        .where(eq(schema.gameEarlyAccess.gameId, game.id))
        .all()
        .map((row) => row.userId)
        .filter((userId) => !qa.has(userId)),
    });
  })
  .post('/games/:id/early-access', async (c) => {
    admin(c, 'admin.members.manage');
    const deps = c.get('deps');
    const game = findGame(deps.db, c.req.param('id'));
    const body = await parseBody(c, z.object({ email: z.email() }).strict());
    const userId = await deps.registry.userDirectory?.userIdForEmail(body.email);
    if (
      !userId ||
      !deps.db
        .select({ email: schema.allowedUsers.email })
        .from(schema.allowedUsers)
        .where(eq(schema.allowedUsers.email, body.email.trim().toLowerCase()))
        .get()
    )
      throw new HttpError(404, 'member_not_found');
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: game.id, userId }).onConflictDoNothing().run();
    return c.body(null, 204);
  })
  .put('/games/:id/early-access/:userId', async (c) => {
    admin(c, 'admin.members.manage');
    const deps = c.get('deps');
    const game = findGame(deps.db, c.req.param('id'));
    const userId = c.req.param('userId');
    const email = await deps.registry.userDirectory?.emailForUser(userId);
    if (
      !email ||
      !deps.db
        .select({ email: schema.allowedUsers.email })
        .from(schema.allowedUsers)
        .where(eq(schema.allowedUsers.email, email.trim().toLowerCase()))
        .get()
    )
      throw new HttpError(404, 'member_not_found');
    deps.db.insert(schema.gameEarlyAccess).values({ gameId: game.id, userId }).onConflictDoNothing().run();
    return c.body(null, 204);
  })
  .delete('/games/:id/early-access/:userId', (c) => {
    admin(c, 'admin.members.manage');
    const deps = c.get('deps');
    const game = findGame(deps.db, c.req.param('id'));
    deps.db
      .delete(schema.gameEarlyAccess)
      .where(and(eq(schema.gameEarlyAccess.gameId, game.id), eq(schema.gameEarlyAccess.userId, c.req.param('userId'))))
      .run();
    return c.body(null, 204);
  })
  // Register a game whose repository already exists — a game living in an Open-Games monorepo — so the next game in
  // that repository takes this path instead of a hand-edited row. The row names the repository and the game's
  // `games/<slug>` folder in it; no provisioner runs and no repository or folder is created. The daemon block links
  // the game to the aiur instance already building that repository.
  .post('/games/import', async (c) => {
    const actor = admin(c, 'game.create');
    const deps = c.get('deps');
    const body = await parseBody(c, RegisterGameBody);
    const ownerId = body.ownerId ?? actor.userId;
    // The owner must be able to edit the game: an allow-list maker or admin who has signed up.
    const owner = deps.db
      .select({ role: schema.allowedUsers.role })
      .from(schema.user)
      .innerJoin(schema.allowedUsers, sql`lower(${schema.user.email}) = ${schema.allowedUsers.email}`)
      .where(eq(schema.user.id, ownerId))
      .get();
    if (!owner || owner.role === 'player') throw new HttpError(404, 'account_not_found');
    // The instance's unit and env file follow the builder's `ogm-aiur@<repository>` convention, so a registration that
    // only names the port and checkout still lands on the daemon row the fleet and the Commands poller read.
    const instance = body.repo.name.toLowerCase();
    const unit = body.daemon.unit ?? unitName(instance);
    const envFile = body.daemon.envFile ?? daemonPaths(homedir(), instance).envFile;
    const game = registerExistingGame(deps.db, {
      ownerId,
      title: body.title,
      repo: body.repo,
      daemon: { ...body.daemon, unit, envFile },
      ...(body.visibility === undefined ? {} : { visibility: body.visibility }),
      repoVisibility: body.repoVisibility,
    });
    // The daemon row is the registration's other half: the operator sees which port and checkout now answer for it.
    return c.json(
      {
        ...gameResponse(game),
        descriptionCheck: body.description === undefined ? 'unchecked' : 'declared',
        daemon: {
          slug: game.slug,
          port: body.daemon.port,
          repo: `${body.repo.owner}/${body.repo.name}`,
          checkoutPath: body.daemon.checkoutPath,
        },
      },
      201,
    );
  })
  .post('/games/:id/delist', (c) => {
    const { db } = c.get('deps');
    const actor = admin(c, 'game.delist');
    const game = oversightGame(db, actor, c.req.param('id'));
    db.transaction((tx) => {
      tx.update(schema.games)
        .set({ delistedAt: game.delistedAt ?? new Date().toISOString() })
        .where(eq(schema.games.id, game.id))
        .run();
      if (!game.delistedAt) invalidateArtifactGrants(tx, 'game', game.id);
    });
    return c.json(gameResponse(findGame(db, game.id)));
  })
  .post('/games/:id/relist', (c) => {
    const { db } = c.get('deps');
    const actor = admin(c, 'game.delist');
    const game = oversightGame(db, actor, c.req.param('id'));
    db.transaction((tx) => {
      tx.update(schema.games).set({ delistedAt: null }).where(eq(schema.games.id, game.id)).run();
      if (game.delistedAt && game.releaseState === 'released')
        tx.insert(schema.gameHealthEvents)
          .values({ gameId: game.id, gameSlug: game.slug, createdAt: new Date().toISOString() })
          .run();
    });
    return c.json(gameResponse(findGame(db, game.id)));
  })
  .post('/games/:id/flag-abuse', async (c) => {
    const { db } = c.get('deps');
    const actor = admin(c, 'game.flag_abuse');
    const game = oversightGame(db, actor, c.req.param('id'));
    const { reason } = await parseBody(c, FlagGameAbuseBody);
    const flag = {
      id: `af_${randomUUID()}`,
      gameId: game.id,
      flaggedBy: actor.userId,
      reason,
      createdAt: new Date().toISOString(),
    };
    db.insert(schema.gameAbuseFlags).values(flag).run();
    const response = {
      id: flag.id,
      gameId: flag.gameId,
      reason: flag.reason,
      createdAt: flag.createdAt,
    } satisfies GameAbuseFlag;
    return c.json({ flag: response }, 201);
  })
  .get('/builds', async (c) => {
    const actor = admin(c, 'admin.analytics.read');
    return c.json({ builds: await instanceBuilds(c.get('deps'), actor) });
  })
  .get('/intake', (c) => {
    admin(c, 'admin.settings.set');
    return c.json(readIntake(c.get('deps').config.intakeDir));
  })
  .get('/mail', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const actor = admin(c, 'admin.members.manage');
    const query = parseQuery(c, z.object({ unopened: flag }));
    const recipients = await mailRecipients(c.get('deps'), actor);
    if (recipients.length === 0) return c.json({ mail: [] });
    const toRecipient = mailToRecipient(recipients);
    const mail = c
      .get('deps')
      .db.select(mailFields)
      .from(schema.mailOutbox)
      .where(query.unopened === '1' ? and(toRecipient, isNull(schema.mailOutbox.openedAt)) : toRecipient)
      .orderBy(desc(schema.mailOutbox.createdAt))
      .limit(50)
      .all();
    return c.json({ mail });
  })
  .get('/mail/:id', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const actor = admin(c, 'admin.members.manage');
    const deps = c.get('deps');
    const recipients = await mailRecipients(deps, actor);
    const message = deps.db
      .select(mailFields)
      .from(schema.mailOutbox)
      .where(and(eq(schema.mailOutbox.id, c.req.param('id')), mailToRecipient(recipients)))
      .get();
    if (!message) throw new HttpError(404, 'mail_not_found');
    return c.json({ message });
  })
  .post('/mail/:id/opened', async (c) => {
    const actor = admin(c, 'admin.members.manage');
    const deps = c.get('deps');
    const row = deps.db
      .select({ to: schema.mailOutbox.to })
      .from(schema.mailOutbox)
      .where(eq(schema.mailOutbox.id, c.req.param('id')))
      .get();
    const recipients = await mailRecipients(deps, actor);
    if (!row || !recipients.includes(row.to.toLowerCase())) throw new HttpError(404, 'mail_not_found');
    markOpened(deps.sqlite, c.req.param('id'));
    return c.body(null, 204);
  });

export default routes;
