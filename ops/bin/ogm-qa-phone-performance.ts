import { readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from 'node:process';
import { qaAppOrigin } from './qa-app-origin.ts';
import { collectPhoneReport } from './qa-phone-performance-budget.ts';
import { BUILD_COOKIE, measurePhonePerformance } from './qa-phone-performance-browser.ts';
import { comparePhoneVersions } from './qa-phone-performance-compare.ts';

function envFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line);
    if (match) values[match[1]!] = match[2]!.replace(/^"(.*)"$/u, '$1');
  }
  return values;
}

/** No verdict, and no fault of the new version. The reason names no address and no credential, so the log may show it. */
class NothingToCompare extends Error {}

async function servedCommit(origin: string, build?: string): Promise<string | undefined> {
  const answer = await fetch(new URL('/ogm-build.json', origin), {
    headers: build ? { cookie: `${BUILD_COOKIE}=${build}` } : {},
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
  const { sha } = answer?.ok ? ((await answer.json().catch(() => ({}))) as { sha?: unknown }) : {};
  return typeof sha === 'string' && /^[0-9a-f]{40}$/u.test(sha) ? sha : undefined;
}

/** The version the preview serves and the one players have, both served by this machine's preview. */
async function versions(app: string, publicApp: string | undefined) {
  const next = await servedCommit(app);
  if (!next) throw new Error('the preview does not say which version it serves');
  const players = publicApp && URL.canParse(publicApp) ? await servedCommit(publicApp) : undefined;
  if (!players) throw new NothingToCompare('the public app does not say which version players have');
  if (players === next) throw new NothingToCompare('players already have this version');
  const kept = await servedCommit(app, players);
  if (kept === next) throw new NothingToCompare('the preview server is older than this check; restart ogm-web-preview');
  if (kept !== players)
    throw new NothingToCompare(`the preview has no build of ${players.slice(0, 12)}, the version players have`);
  return { next, players };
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
  const gameId = game.id;
  const commits = await versions(app, envFile(join(envDir, 'web.env')).OGM_PUBLIC_APP_ORIGIN);
  const cookie = { name: qa.OGM_QA_SESSION_COOKIE_NAME, value: qa.OGM_QA_SESSION_COOKIE };
  const result = await comparePhoneVersions((version) =>
    collectPhoneReport((onProgress) => measurePhonePerformance(app, gameId, cookie, onProgress, out, commits[version])),
  );
  const report = {
    measuredAt: new Date().toISOString(),
    profile: 'Android 390x844, CPU 4x slowdown, 4G 150ms/1.6Mbps; service workers blocked',
    ...commits,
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
  .catch((error: unknown) => {
    if (error instanceof NothingToCompare) {
      process.stdout.write(`nothing to compare: ${error.message}\n`);
      process.exitCode = 3;
      return;
    }
    // Browser errors may contain sensitive URLs or credentials; avoid logging them.
    process.stderr.write('phone performance measurement failed; check configuration and production availability\n');
    process.exitCode = 2;
  });
