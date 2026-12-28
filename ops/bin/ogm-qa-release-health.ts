import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { readApiEnv, releaseChecksEnabled } from './release-check-host.ts';

function lockDatabase(path: string): { path: string; fd: number } {
  const canonical = realpathSync(path);
  let fd: number;
  try {
    fd = openSync(`${canonical}.qa-release-health.lock`, 'a', 0o600);
  } catch {
    throw new LockUnavailable();
  }
  const result = spawnSync('flock', ['-n', '-E', '75', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] });
  if (result.status !== 0 || result.error) {
    closeSync(fd);
    if (result.status === 75 && !result.error) throw new HostStarvation();
    throw new LockUnavailable();
  }
  return { path: canonical, fd };
}

/* A Coming soon game is closed to ordinary players on purpose: it is never opened, nor reported as unavailable. */
const comingSoon = (row: { state: string | null; delisted: string | null }) =>
  row.state === 'coming_soon' && !row.delisted;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--repo' || !args[1]) throw new Error('usage: --repo <checkout>');
  const repo = args[1];
  const api = readApiEnv();
  if (!api.OGM_DATA_DIR) throw new Error('missing data directory');
  const root = process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dbPath = join(api.OGM_DATA_DIR, 'ogm.sqlite3');
  if (!existsSync(dbPath)) throw new Error('database unavailable');
  const lock = lockDatabase(dbPath);
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(lock.path);
    const health = process.env.OGM_QA_GAME_HEALTH || join(repo, 'ops/bin/ogm-qa-game-health');
    const saved = db.prepare('select value from game_health_cursors where name = ?').get('release') as
      { value: number } | undefined;
    const cursor = saved?.value ?? 0;
    const rows = db
      .prepare(
        `select r.id as n, r.release_id as releaseId, r.game_id as gameId, r.build_id as buildId,
        r.game_slug as slug, g.delisted_at as delisted, g.release_state as state, g.published_release_id as current
        from game_health_release_events r left join games g on g.id = r.game_id where r.id > ? order by r.id`,
      )
      .all(cursor) as {
      n: number;
      releaseId: string;
      gameId: string;
      buildId: string;
      slug: string | null;
      delisted: string | null;
      state: string | null;
      current: string | null;
    }[];
    const releaseStatus = await drain(db, 'release', rows, async (row) => {
      if (row.slug?.startsWith('qa-') || comingSoon(row)) {
        process.stdout.write(`release ${row.n}: not checked (ineligible)\n`);
        return;
      }
      if (row.state !== 'released' || row.delisted) {
        if (
          !(await reportFailure(
            `P0 game health: ${row.gameId} became unavailable before release ${row.n} could be checked`,
          ))
        )
          throw new Error('could not report unavailable release');
        return;
      }
      if (row.current !== row.releaseId) {
        if (
          !(await reportFailure(
            `P0 game health: ${row.gameId} release ${row.n} was superseded before it could be checked`,
          ))
        )
          throw new Error('could not report superseded release');
        return;
      }
      check(health, ['--repo', repo, '--game', row.gameId, '--build', row.buildId], lock.fd, api);
    });
    const activationCursor =
      (
        db.prepare('select value from game_health_cursors where name = ?').get('activation') as
          { value: number } | undefined
      )?.value ?? 0;
    const activations = db
      .prepare(
        `select e.id as n, e.game_id as gameId, e.game_slug as slug, e.created_at as createdAt, g.release_state as state,
        g.delisted_at as delisted from game_health_events e left join games g on g.id = e.game_id where e.id > ? order by e.id`,
      )
      .all(activationCursor) as {
      n: number;
      gameId: string;
      slug: string | null;
      createdAt: string;
      state: string | null;
      delisted: string | null;
    }[];
    const activationStatus = await drain(db, 'activation', activations, async (activation) => {
      if (activation.slug?.startsWith('qa-') || comingSoon(activation)) return;
      if (activation.state !== 'released' || activation.delisted) {
        if (
          !(await reportFailure(
            `P0 game health: ${activation.gameId} became unavailable before its activation could be checked, or its refused publish`,
          ))
        )
          throw new Error('could not report unavailable activation');
      } else {
        check(health, ['--repo', repo, '--game', activation.gameId, '--since', activation.createdAt], lock.fd, api);
      }
    });
    if (releaseStatus === 1 || activationStatus === 1) throw new Error('health run did not finish');
    if (releaseStatus === 75 || activationStatus === 75) throw new HostStarvation();
  } finally {
    try {
      db?.close();
    } finally {
      closeSync(lock.fd);
    }
  }
}

function check(health: string, args: string[], fd: number, api: ReturnType<typeof readApiEnv>): void {
  if (JSON.stringify(readApiEnv()) !== JSON.stringify(api)) throw new Error('release health configuration changed');
  const result = spawnSync(health, args, { stdio: ['inherit', 'inherit', 'inherit', fd] });
  if (JSON.stringify(readApiEnv()) !== JSON.stringify(api)) throw new Error('release health configuration changed');
  // A failed game check writes a P0 itself; an inconclusive or interrupted check stays queued.
  if (result.status === 75 && !result.error) throw new HostStarvation();
  if (result.error || result.status === null || ![0, 1, 3].includes(result.status))
    throw new Error('health run did not finish');
}

async function drain<Row extends { n: number }>(
  db: DatabaseSync,
  name: 'release' | 'activation',
  rows: Row[],
  checkEvent: (row: Row) => Promise<void>,
): Promise<0 | 1 | 75> {
  const prefix = `${name}:completed:`;
  const pattern = `${prefix}*`;
  const entries = db.prepare('select value from game_health_cursors where name glob ?').all(pattern) as {
    value: number;
  }[];
  const completed = new Set(entries.map(({ value }) => value));
  let status: 0 | 1 | 75 = 0;
  for (const row of rows) {
    if (!completed.has(row.n)) {
      try {
        await checkEvent(row);
      } catch (error) {
        if (status !== 1) status = error instanceof HostStarvation ? 75 : 1;
        continue;
      }
      // Keep completions after a pending event so the next sweep only retries missing checks.
      if (status) save(db, `${prefix}${row.n}`, row.n);
    }
    if (!status) save(db, name, row.n);
  }
  if (completed.size)
    db.prepare(
      'delete from game_health_cursors where name glob ? and value <= (select value from game_health_cursors where name = ?)',
    ).run(pattern, name);
  return status;
}

function save(db: DatabaseSync, name: string, value: number): void {
  db.prepare(
    'insert into game_health_cursors (name, value) values (?, ?) on conflict(name) do update set value = excluded.value',
  ).run(name, value);
}
async function reportFailure(message = 'P0 release health sweep failed; retrying next minute'): Promise<boolean> {
  process.stderr.write(`${message}\n`);
  const root = process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa');
  try {
    const destination = process.env.OGM_QA_ATTENTION || readFileSync(join(root, 'attention-path'), 'utf8').trim();
    if (!destination) throw new Error('missing destination');
    appendFileSync(destination, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 });
    return true;
  } catch {
    process.stderr.write('P0 release health: Executor attention unavailable; request retained\n');
    return false;
  }
}
class HostStarvation extends Error {}
class LockUnavailable extends Error {}
async function run(): Promise<number> {
  let status = 0;
  try {
    await main();
  } catch (error) {
    if (error instanceof HostStarvation) {
      process.stderr.write(
        'Game health inconclusive: a release or activation check is pending; retrying next minute\n',
      );
      status = 75;
    } else {
      await reportFailure(
        error instanceof LockUnavailable ? 'P0 release health lock unavailable; retrying next minute' : undefined,
      );
      status = 1;
    }
  }
  const repo = process.argv[2] === '--repo' && process.argv[3];
  if (repo && releaseChecksEnabled(readApiEnv())) {
    // A pending live health request must not strand an independent staged candidate.
    const result = spawnSync(
      process.execPath,
      [join(repo, 'ops/bin/ogm-qa-release-check.ts'), '--repo', repo, '--sweep'],
      { stdio: 'inherit' },
    );
    if (!status && (result.error || result.status !== 0)) status = 75;
  }
  return status;
}
run()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(() => {
    process.exitCode = 1;
  });
