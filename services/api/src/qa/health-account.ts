import type { Db } from '@ogm/db';

import type { Auth } from '../auth/auth.js';
import { ensureFixedQaAccount, mintQaSession } from './fixed-accounts.js';

export async function healthSession(db: Db, auth: Auth, input: Parameters<typeof ensureFixedQaAccount>[1]) {
  const { userId, email } = ensureFixedQaAccount(db, input);
  return { email, ...(await mintQaSession(db, auth, userId, input.log)) };
}
