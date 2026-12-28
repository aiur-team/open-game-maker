import type { Principal } from '@ogm/contracts';
import { hasAgentProof } from './agent-proof.js';
import type { Sqlite } from '@ogm/db';

import type { Resolver } from '../app/registry.js';
import type { Auth } from './auth.js';

const FALLBACK_DISPLAY_NAME = 'Player';

export function sessionDisplayName(name: string, email: string): string {
  const trimmed = name.trim().slice(0, 40);
  return trimmed && trimmed.toLowerCase() !== email.trim().toLowerCase() ? trimmed : FALLBACK_DISPLAY_NAME;
}

export type RoleLookup = (email: string) => 'player' | 'maker' | 'admin' | 'qa' | null;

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
    const query = { disableRefresh: c.get('keepSessionExpiry') === true };
    const session = await auth.api.getSession({ headers: c.req.raw.headers, query });
    if (!session) return null;
    const email = session.user.email.trim().toLowerCase();
    const role = roleFor(email);
    if (role === null) return null;
    c.set('sessionId', session.session.id);
    c.set('agentAuthenticated', hasAgentProof(c.get('deps').db, session.session.id, session.user.id));

    // Listed games are every account's (core#2270), so generated hide defaults from before per-game access go at sign-in
    // for every role. Generated defaults have no audit record; preserve deliberate access changes.
    const generated = `email = ? AND access = 'hide' AND NOT EXISTS
      (SELECT 1 FROM game_access_audit a WHERE a.game_id = game_access.game_id AND a.email = game_access.email)`;
    if (sqlite.prepare(`SELECT 1 FROM game_access WHERE ${generated} LIMIT 1`).get(email)) {
      sqlite.prepare(`DELETE FROM game_access WHERE ${generated}`).run(email);
    }
    // An administrator who is also a maintainer stays an administrator: that role allows more, on every game.
    const platformRole: Extract<Principal, { kind: 'user' }>['platformRole'] =
      role === 'qa' ? 'qa' : role === 'admin' ? 'admin' : maintainers.has(email) ? 'maintainer' : 'none';
    return {
      kind: 'user',
      userId: session.user.id,
      displayName: sessionDisplayName(session.user.name, session.user.email),
      platformRole,
      // The allow list alone sets the account type (Kevin 2026-12-09: player, maker, admin).
      capability: role === 'player' ? 'player' : 'creator',
    };
  };
}
