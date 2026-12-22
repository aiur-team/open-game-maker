import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, loadavg } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { runHealthBrowser } from './game-health-browser.ts';
import { frameStarved, healthInfrastructure } from './game-health-infrastructure.ts';
import { currentBuild, gamesToOpen, healthRows, validHealthRow } from './game-health-inventory.ts';
import { playerReleaseFailures } from './game-health-release.ts';
import { recoverReleaseFailure } from './game-health-release-run.ts';
import {
  alert,
  healthExit,
  readHealthReport,
  recordIdentity,
  reportFailure,
  reportUnavailableBuild,
  retryPendingRepairs,
} from './game-health-report.ts';
import { devices, HealthState, healthHolds, healthIdentity } from './game-health-state.ts';
import { readApiEnv, ReleaseCheckHost, releaseChecksEnabled } from './release-check-host.ts';

function attentionPath(): string | undefined {
  if (process.env.OGM_QA_ATTENTION || process.env.HS_ATTENTION)
    return process.env.OGM_QA_ATTENTION || process.env.HS_ATTENTION;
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
    if (
      !key ||
      !['--repo', '--db', '--game', '--build', '--since', '--attention'].includes(key) ||
      !value ||
      key in args
    )
      throw new Error('invalid arguments');
    args[key] = value;
  }
  if (!args['--repo'] || (args['--build'] && !args['--game'])) throw new Error('invalid arguments');
  if (args['--since'] && !Number.isFinite(Date.parse(args['--since']))) throw new Error('invalid arguments');
  return args;
}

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
  // A check that something asked for at this time needs a result from after it.
  const since = args['--since'] ? Date.parse(args['--since']) : 0;
  try {
    let repairPending = !retryPendingRepairs(repo, attention);
    const holds = healthHolds();
    let api: ReturnType<typeof readApiEnv> = {};
    try {
      api = readApiEnv();
    } catch (error) {
      if (!args['--db']) throw error;
    }
    const dbPath = args['--db'] || join(api.OGM_DATA_DIR || '', 'ogm.sqlite3');
    const releaseHost = releaseChecksEnabled(api) ? new ReleaseCheckHost(repo, api) : undefined;
    const releaseGate = api.OGM_ARTIFACT_RELEASE_GATE === 'true' || api.OGM_ARTIFACT_RELEASE_GATE === '1';
    let { rows, deferred } = healthRows(dbPath, releaseGate, args['--game'], args['--build'], holds);
    if (deferred) {
      process.stdout.write(`${deferred}\n`);
      return repairPending ? 2 : 0;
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
    rows = gamesToOpen(rows, holds);
    if (!rows.length) return repairPending ? 2 : 0;
    const state = new HealthState(await healthIdentity());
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
      let passedLegs = 0;
      let ranLegs = 0;
      const markerDir = join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'missing-invites');
      const slug = row.slug || row.id,
        build = row.build;
      if (!validHealthRow(row, build)) {
        alert(attention, `${slug}: missing or invalid build or game identifier`);
        failed = true;
        continue;
      }
      if (!build) {
        const outcome = await reportUnavailableBuild(state, row, repo, attention);
        if (outcome === 'changed') return 75;
        if (outcome === 'pending') repairPending = true;
        failed = true;
        continue;
      }
      for (const role of row.roles)
        for (const device of devices) {
          const key = { game: row.id, build: build!, release: row.releaseId || '', role, device };
          const cached = state.result(key, since);
          if (cached) {
            if (cached.status === 'failed') {
              if (!(await state.isCurrent())) return 75;
              const shouldReport = !state.notification(key).releaseQueued;
              if (shouldReport && !reportFailure(state, key, repo, slug, attention, cached.details!))
                repairPending = true;
              if (role === 'player' && releaseHost && row.releaseId) {
                const recovery = await recoverReleaseFailure({
                  state,
                  key,
                  cached,
                  host: releaseHost,
                  slug,
                  attention,
                });
                if (recovery === 'changed') return 75;
                if (recovery !== 'none') {
                  failed = true;
                  if (recovery === 'pending') keepPlayerPending();
                  continue game;
                }
              }
              failed = true;
            } else if (cached.status === 'passed') {
              ranLegs++;
              if (!cached.sessionHash || recordIdentity(identities, role, cached.sessionHash).length) {
                state.invalidatePasses(key);
                incomplete = true;
                keepPlayerPending();
              } else passedLegs++;
            } else if (cached.status === 'no-access') {
              ranLegs++;
              if (!cached.sessionHash || recordIdentity(identities, role, cached.sessionHash).length) {
                state.invalidatePasses(key);
                incomplete = true;
                keepPlayerPending();
              } else {
                noAccess = true;
                if (!missingInviteReported) {
                  process.stdout.write(`${slug}: health matrix incomplete (no QA invite)\n`);
                  missingInviteReported = true;
                }
              }
            }
            process.stdout.write(`${slug} ${role}/${device}: using previous ${cached.status} result\n`);
            if (cached.status === 'failed') process.stdout.write(`${cached.details}\n`);
            continue;
          }
          const sessionVersion = state.sessionVersion(key);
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
          if (role === 'player') command.push('--expect-build');
          let result = runHealthBrowser(gm, command, repo);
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
              result = runHealthBrowser(gm, command, repo);
            }
          }
          if (
            !(await state.isCurrent()) ||
            sessionVersion !== state.sessionVersion(key) ||
            !currentBuild(dbPath, releaseGate, key, holds)
          )
            return 75;
          const {
            failures,
            actualRole,
            sessionHash,
            emulatedDeviceScaleFactor,
            missingQaInvite,
            transportFailed,
            gameFault,
          } = readHealthReport({ path: join(out, 'health-check.json'), status: result.status, key, identities, state });
          // An operator provisions the maker's and admin's sessions. A game's first role must run, or nothing opens it.
          if (role !== row.roles[0] && failures.length === 1 && failures[0] === `missing ${role} session`) {
            if (!(await state.saveCurrent(key, { status: 'skipped' }, sessionVersion))) return 75;
            process.stdout.write(`${slug} ${role}/${device}: skipped (${role} QA session is not provisioned)\n`);
            continue;
          }
          ranLegs++;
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
            if (!(await state.saveCurrent(key, { status: 'no-access', sessionHash }, sessionVersion))) return 75;
            continue;
          }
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
          if (result.status === 75 && !result.error) {
            hostInconclusive = true;
            if (role === 'player') keepPlayerPending();
            process.stdout.write(`${slug} ${role}/${device}: inconclusive: ${failures.join('; ')}; evidence ${out}\n`);
            continue;
          }
          if (
            result.error ||
            result.status === null ||
            result.status === 124 ||
            ((transportFailed || healthInfrastructure(failures, missingQaInvite, deniedGameResponse)) && !gameFault)
          ) {
            incomplete = true;
            if (role === 'player') keepPlayerPending();
            process.stdout.write(
              `${slug} ${role}/${device}: check incomplete: ${failures.map(String).join('; ')}; evidence ${out}\n`,
            );
            continue;
          }
          if (result.status !== 0 || failures.length) {
            const details =
              failures.map((item) => String(item).slice(0, 300)).join('; ') || `exit ${result.status ?? 'timeout'}`;
            const message = `${slug} ${role}/${device}: ${details}; session role: ${actualRole ?? 'unknown'}; evidence ${out}`;
            if (releaseHost && row.releaseId && role === 'player' && result.status === 1 && !result.error) {
              const evidence = playerReleaseFailures(
                join(out, 'health-check.json'),
                row.id,
                build!,
                device,
                row.releaseId,
              );
              failed = true;
              if (
                !(await state.saveCurrent(key, {
                  status: 'failed',
                  details: message,
                  sessionHash,
                  ...(evidence?.length ? { releaseEvidence: evidence } : {}),
                }))
              )
                return 75;
              if (!reportFailure(state, key, repo, slug, attention, message)) repairPending = true;
              const cached = state.result(key)!;
              const recovery = await recoverReleaseFailure({ state, key, cached, host: releaseHost, slug, attention });
              if (recovery === 'changed') return 75;
              if (recovery !== 'none') {
                if (recovery === 'pending') keepPlayerPending();
                continue game;
              }
              continue;
            }
            failed = true;
            if (!(await state.saveCurrent(key, { status: 'failed', details: message }))) return 75;
            if (!reportFailure(state, key, repo, slug, attention, message)) repairPending = true;
          } else {
            passedLegs++;
            if (!(await state.saveCurrent(key, { status: 'passed', sessionHash }, sessionVersion))) return 75;
            process.stdout.write(
              `${slug} ${role}/${device}: ok (emulated DPR: ${emulatedDeviceScaleFactor ?? 'unknown'}; session role: ${actualRole ?? 'unknown'})\n`,
            );
          }
        }
      if (ranLegs > 0 && passedLegs === ranLegs) rmSync(join(markerDir, row.id), { force: true });
    }
    if (!(await state.isCurrent())) return 75;
    const exit = healthExit(releaseUnsettled, repairPending, incomplete, hostInconclusive, failed, noAccess);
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
