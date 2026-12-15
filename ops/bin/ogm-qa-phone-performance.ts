import { readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from 'node:process';
import { qaAppOrigin } from './qa-app-origin.ts';
import { collectPhoneReport } from './qa-phone-performance-budget.ts';
import { measurePhonePerformance } from './qa-phone-performance-browser.ts';

function envFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line);
    if (match) values[match[1]!] = match[2]!.replace(/^"(.*)"$/u, '$1');
  }
  return values;
}

async function main(): Promise<number> {
  const out = resolve(env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'phone-performance');
  mkdirSync(out, { recursive: true });
  rmSync(join(out, 'latest.json'), { force: true });
  const envDir = env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
  const api = envFile(join(envDir, 'api.env'));
  const qa = envFile(join(envDir, 'qa.env'));
  const app = qaAppOrigin({ ...env, OGM_ENV_DIR: envDir });
  if (
    !app ||
    !URL.canParse(app) ||
    !qa.OGM_QA_SESSION_COOKIE_NAME ||
    !qa.OGM_QA_SESSION_COOKIE ||
    (qa.OGM_QA_SESSION_EXPIRES && !(Date.parse(qa.OGM_QA_SESSION_EXPIRES) > Date.now()))
  )
    throw new Error('app origin or fresh QA session missing');
  const database = new DatabaseSync(join(api.OGM_DATA_DIR || '', 'ogm.sqlite3'), { readOnly: true });
  let game: { id: string } | undefined;
  try {
    game = database
      .prepare("select id from games where slug = 'blobs' and delisted_at is null and release_state = 'released'")
      .get() as { id: string } | undefined;
  } finally {
    database.close();
  }
  if (!game || !/^[A-Za-z0-9_-]+$/u.test(game.id)) throw new Error('released Blobs game not found');
  const result = await collectPhoneReport((onProgress) =>
    measurePhonePerformance(
      app,
      game.id,
      {
        name: qa.OGM_QA_SESSION_COOKIE_NAME,
        value: qa.OGM_QA_SESSION_COOKIE,
      },
      onProgress,
      out,
    ),
  );
  const report = {
    measuredAt: new Date().toISOString(),
    profile: 'Android 390x844, CPU 4x slowdown, 4G 150ms/1.6Mbps; service workers blocked',
    ...result,
  };
  writeFileSync(join(out, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify(report)}\n`);
  return result.incomplete ? 2 : result.failures.length ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(() => {
    // Browser errors may contain sensitive URLs or credentials; avoid logging them.
    process.stderr.write('phone performance measurement failed; check configuration and production availability\n');
    process.exitCode = 2;
  });
