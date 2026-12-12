import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, loadavg } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { playerReleaseFailures } from './game-health-release.ts';
import { readApiEnv, ReleaseCheckHost, releaseChecksEnabled } from './release-check-host.ts';

function attentionPath(): string | undefined {
  if (process.env.OGM_QA_ATTENTION) return process.env.OGM_QA_ATTENTION;
  try {
    return (
      readFileSync(
        join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'attention-path'),
        'utf8',
      ).trim() || undefined
    );
  } catch {
    return undefined;
  }
}
function envFile(path: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/u.exec(line);
    if (match) result[match[1]!] = match[2]!.replace(/^"(.*)"$/u, '$1');
  }
  return result;
}
function alert(path: string | undefined, message: string): void {
  const line = `P0 game health failed: ${message.replace(/[\x00-\x1f\x7f]+/gu, ' ')}`;
  process.stdout.write(`${line}\n`);
  if (path) appendFileSync(path, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
}
function backgroundAccessDenied(item: unknown, origin: string): boolean {
  if (typeof item !== 'string') return false;
  const match = /^HTTP (401|403) (\S+)$/u.exec(item);
  if (!match) return false;
  try {
    const url = new URL(match[2]!);
    return (
      url.origin === origin &&
      ['/api/v1/me/commands', '/api/v1/me/core-commands', '/api/v1/me/executor/thread', '/api/v1/jobs'].includes(
        url.pathname,
      )
    );
  } catch {
    return false;
  }
}
function reportMissingInvite(markerDir: string, gameId: string, slug: string, attention: string): void {
  mkdirSync(markerDir, { recursive: true, mode: 0o700 });
  const marker = join(markerDir, gameId);
  const script = `const fs = require('node:fs');
    const [marker, attention, notice] = process.argv.slice(1);
    if (!fs.existsSync(marker)) {
      fs.appendFileSync(attention, new Date().toISOString() + ' Game health no access: ' + notice + '\\n', {mode: 0o600});
      fs.writeFileSync(marker, 'no QA invite\\n', {mode: 0o600});
      process.stdout.write(notice + '\\n');
    }`;
  const result = spawnSync(
    'flock',
    [
      '-x',
      '-w',
      '10',
      `${marker}.lock`,
      process.execPath,
      '-e',
      script,
      marker,
      attention,
      `${slug}: skipped (no QA invite)`,
    ],
    { encoding: 'utf8' },
  );
  if (result.error || result.status !== 0) throw new Error('could not report missing QA invite');
  process.stdout.write(result.stdout);
}
function argsOf(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i],
      value = argv[i + 1];
    if (!key || !['--repo', '--db', '--game', '--build', '--attention'].includes(key) || !value || key in args)
      throw new Error('invalid arguments');
    args[key] = value;
  }
  if (!args['--repo'] || (args['--build'] && !args['--game'])) throw new Error('invalid arguments');
  return args;
}

type Row = { id: string; slug: string | null; build: string | null; releaseId: string | null };
function isCurrentRelease(dbPath: string, gameId: string, releaseId: string): boolean {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return Boolean(
      db
        .prepare('select 1 from games where id = ? and published_release_id = ? and delisted_at is null')
        .get(gameId, releaseId),
    );
  } finally {
    db.close();
  }
}

function frameStarved(failures: unknown[]): boolean {
  return (
    failures.some((failure) => /^inconclusive: host (?:frame|capture) /u.test(String(failure))) &&
    failures.every((failure) =>
      /^(?:inconclusive: host frame control failed or fell below 20 fps|inconclusive: host frame starvation \(game \d+ frames in 3 s\)|inconclusive: host capture starvation \(\d+ canvas captures timed out\)|game did not reach a ready first frame|locator\.tap: Timeout \d+ms exceeded\.?|browser (?:context )?did not close)$/u.test(
        String(failure),
      ),
    )
  );
}
async function main(): Promise<number> {
  const args = argsOf(process.argv.slice(2));
  const attention = args['--attention'] || attentionPath();
  if (!attention) {
    process.stderr.write('Game health incomplete: Executor attention destination is not configured\n');
    return 2;
  }
  // Check the destination before running a matrix; a failure cannot be treated as a delivered alert.
  try {
    appendFileSync(attention, '', { mode: 0o600 });
  } catch {
    process.stderr.write('Game health incomplete: Executor attention destination is not writable\n');
    return 2;
  }
  const repo = args['--repo']!;
  try {
    const envDir = process.env.OGM_ENV_DIR || join(homedir(), '.config/ogm/env');
    let hook: Record<string, string> = {};
    try {
      hook = envFile(join(envDir, 'qa-hook.env'));
    } catch {}
    const holds = (process.env.OGM_QA_HEALTH_HOLDS ?? hook.OGM_QA_HEALTH_HOLDS ?? '').split(/[\s,]+/u).filter(Boolean);
    if (holds.some((hold) => !/^[A-Za-z0-9_-]+$/u.test(hold))) throw new Error('invalid health hold');
    let api: ReturnType<typeof readApiEnv> = {};
    try {
      api = readApiEnv();
    } catch (error) {
      if (!args['--db']) throw error;
    }
    const dbPath = args['--db'] || join(api.OGM_DATA_DIR || '', 'ogm.sqlite3');
    const db = new DatabaseSync(dbPath, { readOnly: true });
    let rows: Row[];
    const releaseHost = releaseChecksEnabled(api) ? new ReleaseCheckHost(repo, api) : undefined;
    const releaseGate = api.OGM_ARTIFACT_RELEASE_GATE === 'true' || api.OGM_ARTIFACT_RELEASE_GATE === '1';
    try {
      // The release gate selects the release pointer; otherwise the running main branch is authoritative.
      const buildExpr = releaseGate
        ? `(select r.build_id from releases r where r.id = g.published_release_id and r.game_id = g.id)`
        : `(select br.latest_build_id from branches br where br.game_id = g.id and br.name = 'main')`;
      rows = db
        .prepare(
          `select g.id, g.slug, ${buildExpr} as build${releaseHost ? ', g.published_release_id as releaseId' : ''} from games g where g.delisted_at is null and g.release_state = 'released' and (g.slug is null or g.slug not like 'qa-%') order by g.slug, g.id`,
        )
        .all() as Row[];
      if (args['--game']) {
        rows = rows.filter((row) => row.slug === args['--game'] || row.id === args['--game']);
        if (!rows.length) {
          const comingSoon = db
            .prepare(
              "select 1 from games where (id = ? or slug = ?) and release_state = 'coming_soon' and delisted_at is null",
            )
            .get(args['--game'], args['--game']);
          if (comingSoon) {
            process.stdout.write('coming-soon game: health check deferred until activation\n');
            return 0;
          }
          throw new Error('published game not found');
        }
        if (releaseHost && args['--build'] && rows[0]!.build !== args['--build']) {
          process.stdout.write('release already superseded; targeted health check skipped\n');
          return 0;
        }
        if (args['--build'] && !holds.includes(rows[0]!.id) && !(rows[0]!.slug && holds.includes(rows[0]!.slug))) {
          const exists = db
            .prepare('select 1 from builds where id = ? and game_id = ?')
            .get(args['--build'], rows[0]!.id);
          if (!exists) throw new Error('published build not found');
        }
      }
    } finally {
      db.close();
    }
    if (!rows.length) {
      process.stdout.write('Game health check incomplete: no released games were found\n');
      appendFileSync(
        attention,
        `${new Date().toISOString()} Game health check incomplete: no released games were found\n`,
        { mode: 0o600 },
      );
      return 2;
    }
    rows = rows.filter((row) => {
      if (!holds.includes(row.id) && (!row.slug || !holds.includes(row.slug))) return true;
      process.stdout.write(`${row.slug || row.id}: health check skipped (on hold)\n`);
      return false;
    });
    if (!rows.length) return 0;
    const gm = (process.env.OGM_QA_GM || `node ${join(repo, 'packages/gm-cli/dist/index.js')}`).trim().split(/\s+/u);
    let failed = false;
    let incomplete = false;
    let hostInconclusive = false;
    let noAccess = false;
    let releaseUnsettled = false;
    game: for (const row of rows) {
      const keepPlayerPending = () => {
        if (releaseHost && row.releaseId && isCurrentRelease(dbPath, row.id, row.releaseId)) releaseUnsettled = true;
      };
      const identities = new Map<string, string>();
      let missingInviteReported = false;
      let passedNonOwnerLegs = 0;
      let ranNonOwnerLegs = 0;
      const markerDir = join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'missing-invites');
      const slug = row.slug || row.id,
        build = args['--build'] || row.build;
      if (![row.id, slug, build || ''].every((value) => /^[A-Za-z0-9_-]+$/u.test(value))) {
        alert(attention, `${slug}: missing or invalid build or game identifier`);
        failed = true;
        continue;
      }
      for (const role of ['owner', 'player', 'maker', 'admin'])
        for (const device of ['iphone', 'android']) {
          const parent = join(repo, 'assets-local/review/app/game-health', build!, role, device);
          mkdirSync(parent, { recursive: true });
          let out = mkdtempSync(join(parent, 'run-'));
          const command = [
            ...gm.slice(1),
            'qa',
            'health-check',
            row.id,
            build!,
            '--role',
            role,
            '--device',
            device,
            '--out',
            out,
          ];
          if (role === 'player' && (releaseHost || (args['--build'] && (releaseGate || row.build === args['--build']))))
            command.push('--expect-build');
          let result = spawnSync(gm[0]!, command, { cwd: repo, encoding: 'utf8', timeout: 540_000 });
          if (result.status === 75 && !result.error && (loadavg()[0] ?? 0) >= 50) {
            let starved = false;
            try {
              const report = JSON.parse(readFileSync(join(out, 'health-check.json'), 'utf8')) as { failures?: unknown };
              starved = Array.isArray(report.failures) && frameStarved(report.failures);
            } catch {}
            if (starved) {
              process.stdout.write(`${slug} ${role}/${device}: host busy; retrying once; first evidence ${out}\n`);
              out = mkdtempSync(join(parent, 'run-'));
              command[command.indexOf('--out') + 1] = out;
              result = spawnSync(gm[0]!, command, { cwd: repo, encoding: 'utf8', timeout: 540_000 });
            }
          }
          let failures: unknown[];
          let actualRole: string | undefined;
          let emulatedDeviceScaleFactor: number | undefined;
          let missingQaInvite = false;
          try {
            const report = JSON.parse(readFileSync(join(out, 'health-check.json'), 'utf8')) as {
              failures?: unknown;
              actualRole?: unknown;
              emulatedDeviceScaleFactor?: unknown;
              sessionUserHash?: unknown;
              missingQaInvite?: unknown;
            };
            if (!Array.isArray(report.failures)) throw new Error('invalid report');
            failures = report.failures;
            if (
              typeof report.emulatedDeviceScaleFactor === 'number' &&
              Number.isFinite(report.emulatedDeviceScaleFactor)
            )
              emulatedDeviceScaleFactor = report.emulatedDeviceScaleFactor;
            missingQaInvite = report.missingQaInvite === true;
            if ((result.status === 0 && failures.length === 0) || missingQaInvite) {
              if (typeof report.sessionUserHash !== 'string' || !/^[0-9a-f]{64}$/u.test(report.sessionUserHash)) {
                failures.push('session identity was not recorded');
              } else {
                const previous = identities.get(role);
                if (previous && previous !== report.sessionUserHash)
                  failures.push('role uses different accounts across devices');
                if ([...identities].some(([otherRole, hash]) => otherRole !== role && hash === report.sessionUserHash))
                  failures.push('two role legs use the same account');
                identities.set(role, report.sessionUserHash);
              }
            }
            if (
              typeof report.actualRole === 'string' &&
              ['qa', 'owner', 'player', 'maker', 'admin'].includes(report.actualRole)
            )
              actualRole = report.actualRole;
          } catch {
            failures = ['check did not produce a valid report'];
          }
          // Owner, maker and admin sessions exist only once an operator provisions them; the player leg is always on.
          if (role !== 'player' && failures.length === 1 && failures[0] === `missing ${role} session`) {
            process.stdout.write(`${slug} ${role}/${device}: skipped (${role} QA session is not provisioned)\n`);
            continue;
          }
          if (role !== 'owner') ranNonOwnerLegs++;
          const deniedGameResponse = (item: unknown): boolean => {
            if (typeof item !== 'string' || !item.startsWith('HTTP 403 ')) return false;
            try {
              return new URL(item.slice(9)).pathname === `/api/v1/games/${row.id}`;
            } catch {
              return false;
            }
          };
          const gameDenial = failures.find(deniedGameResponse);
          const denialOrigin = typeof gameDenial === 'string' ? new URL(gameDenial.slice(9)).origin : '';
          if (
            missingQaInvite &&
            result.status === 1 &&
            !result.error &&
            role !== 'owner' &&
            failures.filter((item) => item === `session is not the requested ${role} for this game`).length === 1 &&
            failures.some(deniedGameResponse) &&
            failures.every(
              (item) =>
                item === `session is not the requested ${role} for this game` ||
                deniedGameResponse(item) ||
                backgroundAccessDenied(item, denialOrigin),
            )
          ) {
            noAccess = true;
            if (!missingInviteReported) {
              reportMissingInvite(markerDir, row.id, slug, attention);
              process.stdout.write(`${slug}: health matrix incomplete (no QA invite)\n`);
              missingInviteReported = true;
            }
            continue;
          }
          const browserDeadline = failures.includes('health check exceeded its browser deadline');
          if (
            result.status === 75 &&
            !result.error &&
            /^inconclusive-host: API restarted during the check /u.test(String(failures[0]))
          ) {
            // A deploy restart, not the game (#2377): the request stays queued and the retry timer checks again.
            hostInconclusive = true;
            if (role === 'player') keepPlayerPending();
            process.stdout.write(`${slug} ${role}/${device}: ${failures.join('; ')}; evidence ${out}\n`);
            continue;
          }
          if (result.status === 75 && !result.error && frameStarved(failures)) {
            hostInconclusive = true;
            if (role === 'player') keepPlayerPending();
            process.stdout.write(`${slug} ${role}/${device}: inconclusive: ${failures.join('; ')}; evidence ${out}\n`);
            continue;
          }
          const infrastructure =
            failures.length > 0 &&
            failures.every(
              (item) =>
                (missingQaInvite && deniedGameResponse(item)) ||
                (browserDeadline &&
                  /^(?:(?:page|locator|frame)\.[\w]+: )?(?:Target page, context or browser has been closed|Timeout \d+ms exceeded\.?)/u.test(
                    String(item),
                  )) ||
                /^(?:no free capture slot after \d+ ms|health check exceeded its browser deadline|public games host DNS unavailable|(?:page\.evaluate: )?TimeoutError.*|browser (?:launch|context|page) timed out|browser (?:context )?did not close|(?:(?:page|locator|frame)\.[\w]+: )?Target page, context or browser has been closed|check did not produce a valid report|app or games origin is missing|missing (?:or expired )?(?:owner|player|maker|admin) session|(?:owner|player|maker|admin) session file must have mode 0600|session is not the requested (?:owner|player|maker|admin) for this game|session identity was not recorded|role uses different accounts across devices|two role legs use the same account)$/u.test(
                  String(item),
                ),
            );
          if (
            infrastructure ||
            ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' &&
              failures.length === 1 &&
              failures[0] === 'check did not produce a valid report')
          ) {
            incomplete = true;
            if (role === 'player') keepPlayerPending();
            process.stdout.write(
              `${slug} ${role}/${device}: check incomplete: ${failures.map(String).join('; ')}; evidence ${out}\n`,
            );
            continue;
          }
          if (result.status !== 0 || failures.length) {
            failed = true;
            const details =
              failures.map((item) => String(item).slice(0, 300)).join('; ') || `exit ${result.status ?? 'timeout'}`;
            alert(
              attention,
              `${slug} ${role}/${device}: ${details}; session role: ${actualRole ?? 'unknown'}; evidence ${out}`,
            );
            if (releaseHost && row.releaseId && role === 'player' && result.status === 1 && !result.error) {
              const evidence = playerReleaseFailures(
                join(out, 'health-check.json'),
                row.id,
                build!,
                device,
                row.releaseId,
              );
              if (!evidence) {
                keepPlayerPending();
                continue;
              }
              if (evidence.length) {
                const retryOut = mkdtempSync(join(parent, 'run-'));
                command[command.indexOf('--out') + 1] = retryOut;
                const retry = spawnSync(gm[0]!, command, { cwd: repo, encoding: 'utf8', timeout: 540_000 });
                const repeated = playerReleaseFailures(
                  join(retryOut, 'health-check.json'),
                  row.id,
                  build!,
                  device,
                  row.releaseId,
                );
                if (
                  retry.error ||
                  ![0, 1].includes(retry.status ?? -1) ||
                  !repeated ||
                  (retry.status === 1 && !evidence.some((failure) => repeated.includes(failure)))
                ) {
                  keepPlayerPending();
                } else if (retry.status === 1) {
                  const outcome = await releaseHost.failure({
                    gameId: row.id,
                    slug,
                    buildId: build!,
                    releaseId: row.releaseId,
                  });
                  process.stdout.write(`${slug} ${build}: confirmed live failure (${outcome.publishResult})\n`);
                  continue game;
                }
              }
            }
          } else {
            if (role !== 'owner') passedNonOwnerLegs++;
            process.stdout.write(
              `${slug} ${role}/${device}: ok (emulated DPR: ${emulatedDeviceScaleFactor ?? 'unknown'}; session role: ${actualRole ?? 'unknown'})\n`,
            );
          }
        }
      if (ranNonOwnerLegs > 0 && passedNonOwnerLegs === ranNonOwnerLegs)
        rmSync(join(markerDir, row.id), { force: true });
    }
    const exit = releaseUnsettled ? 75 : failed ? 1 : incomplete ? 2 : hostInconclusive ? 75 : noAccess ? 3 : 0;
    process.stdout.write(`exit=${exit} qa-game-health\n`);
    return exit;
  } catch (error) {
    try {
      const line = `Game health check incomplete: ${error instanceof Error ? error.name : 'Error'}`;
      process.stdout.write(`${line}\n`);
      appendFileSync(attention, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
    } catch {}
    return 2;
  }
}
main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(async () => {
    process.stderr.write('Game health incomplete: invalid arguments or notification failure\n');
    process.exitCode = 2;
  });
