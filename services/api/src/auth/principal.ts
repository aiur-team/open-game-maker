import type { Principal } from '@ogm/contracts';
import { AGENT_CREDENTIAL_INVALID, AGENT_TOKEN_PREFIX } from '@ogm/contracts/agents';
import type { Context } from 'hono';
import { hasAgentProof } from './agent-proof.js';
import type { Sqlite } from '@ogm/db';

import { agentForToken, agentOfSession, liveAgent, touchAgent } from '../agents/store.js';
import { HttpError } from '../app/errors.js';
import type { Resolver } from '../app/registry.js';
import type { ApiBindings } from '../app/types.js';
import type { Auth } from './auth.js';

const FALLBACK_DISPLAY_NAME = 'Player';

export function sessionDisplayName(name: string, email: string): string {
  const trimmed = name.trim().slice(0, 40);
  return trimmed && trimmed.toLowerCase() !== email.trim().toLowerCase() ? trimmed : FALLBACK_DISPLAY_NAME;
}

export type RoleLookup = (email: string) => 'player' | 'maker' | 'admin' | 'qa' | null;

/**
 * An agent's credential (#4691) becomes its own session's token in this request's headers, because every later check of
 * the session (play grants, frame bindings, media passes, chat streams) reads it from there. The cookie goes: a refused
 * credential must never fall back to the person who happens to be signed in.
 */
function useAgentSession(c: Context<ApiBindings>): boolean {
  const { headers } = c.req.raw;
  const token = /^Bearer\s+(\S+)$/iu.exec(headers.get('authorization') ?? '')?.[1];
  if (!token?.startsWith(AGENT_TOKEN_PREFIX)) return false;
  const { db, config } = c.get('deps');
  const agent = config.agentSignIn === true ? agentForToken(db, token) : undefined;
  if (!agent) throw new HttpError(401, AGENT_CREDENTIAL_INVALID);
  touchAgent(db, agent.id);
  headers.set('authorization', `Bearer ${agent.sessionToken}`);
  headers.delete('cookie');
  return true;
}

// A session cookie or `Authorization: Bearer <session token>` (bearer plugin) becomes a `user`. The
// allow list decides whether the address may sign in at all and which role it holds. `maintainers` is the operator's break-glass set from
// `OGM_MAINTAINER_EMAILS`, kept as its own audited platform role.
export function sessionResolver(
  auth: Auth,
  sqlite: Sqlite,
  roleFor: RoleLookup,
  maintainers: ReadonlySet<string> = new Set(),
): Resolver {
  return async (c) => {
    // A media URL's check must not slide the session's expiry: its holder is not the person using the app.
    const byAgent = useAgentSession(c);
    const query = { disableRefresh: byAgent || c.get('keepSessionExpiry') === true };
    const session = await auth.api.getSession({ headers: c.req.raw.headers, query });
    const email = session?.user.email.trim().toLowerCase();
    const role = email === undefined ? null : roleFor(email);
    if (!session || email === undefined || role === null) {
      if (byAgent) throw new HttpError(401, AGENT_CREDENTIAL_INVALID);
      return null;
    }
    // Every way to an agent's session, a media pass included, gives the agent and never its user in person.
    const { db, config } = c.get('deps');
    const agentId = agentOfSession(db, session.session.id)?.id;
    const agent = agentId !== undefined && config.agentSignIn === true ? liveAgent(db, agentId) : undefined;
    if (agentId !== undefined && !agent) return null;
    c.set('sessionId', session.session.id);
    // The user signed in freshly to approve the agent, and may end it at any time.
    c.set('agentAuthenticated', !!agent || hasAgentProof(db, session.session.id, session.user.id));

    // Listed games are every account's (core#2270), so generated hide defaults from before per-game access go at sign-in
    // for every role. Generated defaults have no audit record; preserve deliberate access changes.
    const generated = `email = ? AND access = 'hide' AND NOT EXISTS
      (SELECT 1 FROM game_access_audit a WHERE a.game_id = game_access.game_id AND a.email = game_access.email)`;
    if (sqlite.prepare(`SELECT 1 FROM game_access WHERE ${generated} LIMIT 1`).get(email)) {
      sqlite.prepare(`DELETE FROM game_access WHERE ${generated}`).run(email);
    }
    // An administrator who is also a maintainer stays an administrator: that role allows more, on every game.
    const ownRole: Extract<Principal, { kind: 'user' }>['platformRole'] =
      role === 'qa' ? 'qa' : role === 'admin' ? 'admin' : maintainers.has(email) ? 'maintainer' : 'none';
    // Without its scope an agent has none of its user's rights over other people's games.
    const platformRole = agent && ownRole !== 'qa' && !agent.scopes.includes('admin') ? 'none' : ownRole;
    return {
      kind: 'user',
      userId: session.user.id,
      displayName: sessionDisplayName(session.user.name, session.user.email),
      platformRole,
      // The allow list alone sets the account type (Kevin 2026-12-09: player, maker, admin).
      capability: role === 'player' ? 'player' : 'creator',
      ...(agent ? { agent: { id: agent.id, scopes: agent.scopes } } : {}),
    };
  };
}
