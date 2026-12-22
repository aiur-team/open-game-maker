import { randomUUID } from 'node:crypto';

import { schema, type Db } from '@ogm/db';

import { authContextFor } from '../../src/auth/routes.js';
import type { AppDeps } from '../../src/app/types.js';
import { mintQaSession } from '../../src/qa/fixed-accounts.js';

// A read-only `qa` platform-role session. No endpoint mints one any more (#2953); the role itself still exists.
export async function readOnlyQaCookie(deps: AppDeps, email = 'readonly@example.test'): Promise<string> {
  const db: Db = deps.db;
  const userId = `u_${randomUUID()}`;
  const now = new Date();
  db.insert(schema.allowedUsers)
    .values({ email, role: 'player', addedBy: 'qa-health', addedAt: now.toISOString() })
    .run();
  db.insert(schema.qaUsers).values({ email }).run();
  db.insert(schema.user)
    .values({ id: userId, email, name: 'QA', emailVerified: true, createdAt: now, updatedAt: now })
    .run();
  const { cookie } = await mintQaSession(db, authContextFor(deps)!.auth, userId, deps.log);
  return `${cookie.name}=${cookie.value}`;
}
