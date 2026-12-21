// Run inside the API container (compose-test.sh mounts it in services/api): signs in the QA maker fixture account,
// which owns one QA Review game, the way /internal/qa/session does on the studio. Prints {cookie, gameId}.
import { join } from 'node:path';

import { openDb } from '@ogm/db';

import { createAuth } from './dist/auth/auth.js';
import { loadAuthEnv } from './dist/auth/env.js';
import { qaAccountEmail } from './dist/auth/qa-accounts.js';
import { ensureQaAccount } from './dist/qa/account.js';
import { mintQaSession } from './dist/qa/fixed-accounts.js';

const log = () => {};
const env = loadAuthEnv();
const { db } = openDb(join(process.env.OGM_DATA_DIR, 'ogm.sqlite3'));
const auth = createAuth({ db, env, mail: { send: async () => ({ id: 'smoke' }) }, isAllowed: () => true, log });
const appOrigin = env.OGM_APP_ORIGIN;
const state = ensureQaAccount(db, {
  email: qaAccountEmail('maker', appOrigin),
  appOrigin,
  maintainers: new Set(),
  log,
});
const { cookie } = await mintQaSession(db, auth, state.userId, log);
console.log(JSON.stringify({ cookie: `${cookie.name}=${cookie.value}`, gameId: state.gameId }));
