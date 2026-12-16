import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { verifiedGameFault } from './game-health-infrastructure.ts';
import { unavailableBuildKey, type HealthRow } from './game-health-inventory.ts';
import type { HealthKey, HealthState } from './game-health-state.ts';

const attempted = new Set<string>();
const delivered = new Set<string>();
type Repair = Pick<HealthKey, 'game' | 'build' | 'release'> & {
  slug: string;
  phase: 'live' | 'unavailable';
  details: string;
  marker: string;
};

function repairDir(): string {
  return join(process.env.OGM_QA_ROOT || join(homedir(), '.local/state/ogm/qa'), 'game-health-repairs');
}

function repairFiles(): string[] {
  try {
    return readdirSync(repairDir()).filter((entry) => entry.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function hasPendingRepairs(): boolean {
  return repairFiles().length > 0;
}

function deliverRepair(repo: string, repair: Repair, file: string): boolean {
  if (attempted.has(repair.game)) return false;
  attempted.add(repair.game);
  const script = process.env.OGM_QA_GAME_REPAIR || join(repo, 'ops/bin/ogm-game-repair');
  const result = spawnSync(script, [repair.game, repair.slug, repair.build, repair.phase], {
    timeout: 120_000,
    stdio: ['ignore', 2, 2],
  });
  if (result.error || result.status !== 0) {
    process.stderr.write(`Game health repair delivery pending for ${repair.slug}\n`);
    return false;
  }
  delivered.add(JSON.stringify([repair.game, repair.build, repair.release]));
  rmSync(file, { force: true });
  return true;
}

export function retryPendingRepairs(repo: string, attention: string): boolean {
  let complete = true;
  for (const name of repairFiles()) {
    const file = join(repairDir(), name);
    try {
      const repair = JSON.parse(readFileSync(file, 'utf8')) as Repair;
      if (
        ![repair.game, repair.slug, repair.build].every((value) => /^[A-Za-z0-9_-]+$/u.test(value)) ||
        !['live', 'unavailable'].includes(repair.phase) ||
        typeof repair.details !== 'string' ||
        !/^\[health-incident:[0-9a-f]{64}\]$/u.test(repair.marker)
      )
        throw new Error('invalid repair');
      alertIncident(attention, repair.details, repair.marker);
      if (!deliverRepair(repo, repair, file)) complete = false;
    } catch {
      complete = false;
    }
  }
  return complete;
}

export function healthExit(
  releaseUnsettled: boolean,
  repairPending: boolean,
  incomplete: boolean,
  hostInconclusive: boolean,
  failed: boolean,
  noAccess: boolean,
): number {
  if (releaseUnsettled) return 75;
  if (repairPending || incomplete) return 2;
  if (hostInconclusive) return 75;
  if (failed) return 1;
  return noAccess ? 3 : 0;
}

export function alert(path: string | undefined, message: string): void {
  const line = `P0 game health failed: ${message.replace(/[\x00-\x1f\x7f]+/gu, ' ')}`;
  process.stdout.write(`${line}\n`);
  if (path) appendFileSync(path, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
}

export function alertOnce(state: HealthState, key: HealthKey, attention: string, details: string): void {
  if (state.notification(key).alerted) return;
  const marker = `[health-incident:${state.notificationId(key)}]`;
  alertIncident(attention, details, marker);
  state.updateNotification(key, { alerted: true });
}

function alertIncident(attention: string, details: string, marker: string): void {
  if (!readFileSync(attention, 'utf8').includes(marker)) alert(attention, `${details} ${marker}`);
}

export function reportFailure(
  state: HealthState,
  key: HealthKey,
  repo: string,
  slug: string,
  attention: string,
  details: string,
  phase: 'live' | 'unavailable' = 'live',
): boolean {
  const notice = state.notification(key);
  const incident = JSON.stringify([key.game, key.build, key.release]);
  let pending: { repair: Repair; file: string } | undefined;
  if (!notice.repaired && !delivered.has(incident)) {
    const repair = {
      game: key.game,
      slug,
      build: key.build,
      release: key.release,
      phase,
      details,
      marker: `[health-incident:${state.notificationId(key)}]`,
    };
    const dir = repairDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${key.game}.json`);
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(repair), { mode: 0o600 });
    renameSync(temporary, file);
    pending = { repair, file };
  }
  alertOnce(state, key, attention, details);
  if (notice.repaired) return true;
  if (pending && !deliverRepair(repo, pending.repair, pending.file)) return false;
  state.updateNotification(key, { repaired: true });
  return true;
}

export function recordIdentity(identities: Map<string, string>, role: string, hash: string): string[] {
  const errors: string[] = [];
  const previous = identities.get(role);
  if (previous && previous !== hash) errors.push('role uses different accounts across devices');
  if ([...identities].some(([otherRole, value]) => otherRole !== role && value === hash))
    errors.push('two role legs use the same account');
  identities.set(role, hash);
  return errors;
}

export function readHealthReport(options: {
  path: string;
  status: number | null;
  key: HealthKey;
  identities: Map<string, string>;
  state: HealthState;
}): {
  failures: unknown[];
  actualRole?: string;
  sessionHash?: string;
  emulatedDeviceScaleFactor?: number;
  missingQaInvite: boolean;
  transportFailed: boolean;
  gameFault: boolean;
} {
  const { path, status, key, identities, state } = options;
  try {
    const report = JSON.parse(readFileSync(path, 'utf8')) as {
      failures?: unknown;
      actualRole?: unknown;
      emulatedDeviceScaleFactor?: unknown;
      sessionUserHash?: unknown;
      missingQaInvite?: unknown;
      releaseTransportFailed?: unknown;
      observedBuild?: unknown;
      observedBuildMatches?: unknown;
      buildDocumentLoaded?: unknown;
      gameFrameFaults?: unknown;
      missingBuildFiles?: unknown;
      gameId?: unknown;
      buildId?: unknown;
      role?: unknown;
      observedReleaseIds?: unknown;
    };
    if (!Array.isArray(report.failures)) throw new Error('invalid report');
    const failures: unknown[] = report.failures;
    const sessionHash =
      typeof report.sessionUserHash === 'string' && /^[0-9a-f]{64}$/u.test(report.sessionUserHash)
        ? report.sessionUserHash
        : undefined;
    const missingQaInvite = report.missingQaInvite === true;
    if ((status === 0 && failures.length === 0) || missingQaInvite) {
      const errors = sessionHash
        ? recordIdentity(identities, key.role, sessionHash)
        : ['session identity was not recorded'];
      if (sessionHash && errors.length) state.invalidatePasses(key);
      failures.push(...errors);
    }
    return {
      failures,
      sessionHash,
      missingQaInvite,
      transportFailed: report.releaseTransportFailed === true,
      gameFault: verifiedGameFault(report, key),
      actualRole:
        typeof report.actualRole === 'string' && ['player', 'maker', 'admin'].includes(report.actualRole)
          ? report.actualRole
          : undefined,
      emulatedDeviceScaleFactor:
        typeof report.emulatedDeviceScaleFactor === 'number' && Number.isFinite(report.emulatedDeviceScaleFactor)
          ? report.emulatedDeviceScaleFactor
          : undefined,
    };
  } catch {
    return {
      failures: ['check did not produce a valid report'],
      missingQaInvite: false,
      transportFailed: false,
      gameFault: false,
    };
  }
}

export async function reportUnavailableBuild(
  state: HealthState,
  row: HealthRow,
  repo: string,
  attention: string,
): Promise<'changed' | 'pending' | 'reported'> {
  const key = unavailableBuildKey(row);
  const slug = row.slug || row.id;
  const details = `${slug}: no usable published build`;
  if (!state.result(key) && !(await state.saveCurrent(key, { status: 'failed', details }))) return 'changed';
  return reportFailure(state, key, repo, slug, attention, details, row.repairBuild ? 'live' : 'unavailable')
    ? 'reported'
    : 'pending';
}
