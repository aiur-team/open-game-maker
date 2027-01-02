import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';

import { schema } from '@ogm/db';
import { authorize, type Actor } from '@ogm/policy';
import { eq } from 'drizzle-orm';

import { actorFromPrincipal, requireAuthorization } from '../accounts/actor.js';
import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { normalizeEmail } from '../auth/access.js';
import { qaEmails, refuseQaActor } from '../auth/qa-accounts.js';
import {
  addAllowedUser,
  listAllowedUsers,
  removeAllowedUser,
  roleForEmail,
  setAllowedRole,
} from '../auth/allow-list.js';
import { weeklyLimits } from '../budget/weekly-jobs.js';
import { energyProbeOwnsEmail } from '../qa/energy-probe.js';

// The instance sign-in allow list and its roles. Every route is admin-only, so a player cannot
// reach user management even by hand-crafting the request.
export const prefix = '/api/v1/admin/users';

const email = z.string().trim().toLowerCase().pipe(z.email());
const role = z.enum(['player', 'maker', 'admin']);
type ListedRole = z.infer<typeof role>;

const AddUserBody = z.object({ email, role, gameId: z.string().min(1).optional() }).strict();
const PatchUserBody = z.object({ role }).strict();
// Not strict: a web app from before #4034 still sends an edit limit, which is dropped.
const WeeklyBudgetBody = z.object({ newGames: z.number().int().nonnegative().nullable() });
const InviteBody = z.object({ gameId: z.string().min(1).optional() }).strict();

type Caller = { actor: Actor; email: string };

function admin(c: Context<ApiBindings>): Caller {
  const principal = requirePrincipal(c, ['user']);
  const actor = actorFromPrincipal(principal);
  requireAuthorization(authorize(actor, 'admin.members.manage'));
  const row = c
    .get('deps')
    .db.select({ email: schema.user.email })
    .from(schema.user)
    .where(eq(schema.user.id, actor.userId))
    .get();
  return { actor, email: normalizeEmail(row?.email ?? '') };
}

const INVITED_TO: Record<ListedRole, string> = {
  player: 'to play',
  maker: 'to make games',
  admin: 'as an admin',
};

/**
 * The mail opens the "You're invited" page, which names the role and signs the address in like any other (#4009). The
 * allow list is the account, so the link holds no secret and needs no end (core#2272).
 */
async function sendInvite(deps: AppDeps, to: string, invited: ListedRole, gameId?: string): Promise<void> {
  const mail = deps.registry.mailSender;
  if (!mail) throw new HttpError(503, 'mail_sender_unavailable');
  const page = new URL('/signin', deps.config.appOrigin);
  page.searchParams.set('invite', invited);
  page.searchParams.set('next', gameId ? `/g/${encodeURIComponent(gameId)}` : '/games');
  try {
    await mail.send({
      to,
      subject: 'Your Open Game Maker invitation',
      text: `You’re invited ${INVITED_TO[invited]} on Open Game Maker. Open this page and sign in with this email address:\n\n${page.href}\n`,
    });
  } catch {
    deps.log({ event: 'admin-invite-mail-failed', reason: 'send_failed' });
    throw new HttpError(502, 'mail_failed');
  }
}

function requireGame(deps: AppDeps, gameId: string): void {
  const game = deps.db.select({ test: schema.games.test }).from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game || game.test) throw new HttpError(404, 'game_not_found');
}

const routes = new Hono<ApiBindings>()
  .get('/', (c) => {
    admin(c);
    const db = c.get('deps').db;
    const qa = qaEmails(db);
    return c.json({
      users: listAllowedUsers(db)
        .filter((user) => !qa.has(user.email))
        .map((user) => ({ ...user, weeklyBudget: weeklyLimits(db, user.email, user.role) })),
    });
  })
  .post('/', async (c) => {
    const { actor } = admin(c);
    const deps = c.get('deps');
    const body = await parseBody(c, AddUserBody);
    if (body.gameId) requireGame(deps, body.gameId);
    refuseQaActor(deps.db, actor.userId);
    const added = addAllowedUser(deps.db, { email: body.email, role: body.role, addedBy: actor.userId });
    if (!added) throw new HttpError(409, 'email_already_listed');
    try {
      await sendInvite(deps, added.email, body.role, body.gameId);
    } catch (error) {
      removeAllowedUser(deps.db, added.email);
      throw error;
    }
    return c.json({ user: added }, 201);
  })
  .patch('/:email', async (c) => {
    const { email: callerEmail, actor } = admin(c);
    const body = await parseBody(c, PatchUserBody);
    const address = normalizeEmail(c.req.param('email'));
    const deps = c.get('deps');
    refuseQaActor(deps.db, actor.userId);
    if (address === callerEmail && body.role !== 'admin') throw new HttpError(409, 'self_demote');
    if (roleForEmail(deps.db, address) === 'qa') throw new HttpError(409, 'qa_role_managed');
    if (!setAllowedRole(deps.db, address, body.role, actor.userId)) throw new HttpError(404, 'user_not_found');
    return c.json({ user: listAllowedUsers(deps.db).find((row) => row.email === address) });
  })
  .put('/:email/weekly-budget', async (c) => {
    admin(c);
    const db = c.get('deps').db;
    const address = normalizeEmail(c.req.param('email'));
    if (roleForEmail(db, address) === null) throw new HttpError(404, 'user_not_found');
    const budget = await parseBody(c, WeeklyBudgetBody);
    if (energyProbeOwnsEmail(db, address)) throw new HttpError(409, 'qa_energy_probe_active');
    db.insert(schema.weeklyJobBudgets)
      .values({ email: address, ...budget })
      .onConflictDoUpdate({ target: schema.weeklyJobBudgets.email, set: budget })
      .run();
    return c.json({ weeklyBudget: budget });
  })
  .delete('/:email', (c) => {
    const { email: callerEmail, actor } = admin(c);
    const address = normalizeEmail(c.req.param('email'));
    refuseQaActor(c.get('deps').db, actor.userId);
    if (address === callerEmail) throw new HttpError(409, 'self_remove');
    if (energyProbeOwnsEmail(c.get('deps').db, address)) throw new HttpError(409, 'qa_energy_probe_active');
    if (!removeAllowedUser(c.get('deps').db, address)) throw new HttpError(404, 'user_not_found');
    return c.body(null, 204);
  })
  .post('/:email/invite', async (c) => {
    admin(c);
    const deps = c.get('deps');
    const address = normalizeEmail(c.req.param('email'));
    const body = await parseBody(c, InviteBody);
    // The invite re-checks the address, so a resend can never mail someone the list does not hold.
    const existingRole = roleForEmail(deps.db, address);
    if (existingRole === null) throw new HttpError(404, 'user_not_found');
    if (existingRole === 'qa') throw new HttpError(403, 'qa_read_only');
    if (body.gameId) requireGame(deps, body.gameId);
    await sendInvite(deps, address, existingRole, body.gameId);
    return c.json({ invited: address });
  });

export default routes;
