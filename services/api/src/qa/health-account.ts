import type { Db } from '@ogm/db';

import type { Auth } from '../auth/auth.js';
import { ensureFixedQaAccount, mintQaSession } from './fixed-accounts.js';

export async function healthSession(db: Db, auth: Auth, input: Parameters<typeof ensureFixedQaAccount>[1]) {
  const { userId, email } = ensureFixedQaAccount(db, input);
  const session = await mintQaSession(
    db,
    auth,
    userId,
    input.log,
    input.role === 'qa' ? { agentProof: true } : undefined,
  );
  return { email, ...session };
}
