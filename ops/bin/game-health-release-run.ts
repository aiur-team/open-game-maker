import { alertOnce } from './game-health-report.ts';
import { devices, type HealthKey, type HealthResult, type HealthState } from './game-health-state.ts';
import type { ReleaseCheckHost } from './release-check-host.ts';

function matchingFailure(state: HealthState, key: HealthKey, cached: HealthResult): boolean {
  if (!cached.sessionHash || !cached.releaseEvidence?.length) return false;
  return devices.some((device) => {
    if (device === key.device) return false;
    const other = state.result({ ...key, device });
    return (
      other?.status === 'failed' &&
      other.sessionHash === cached.sessionHash &&
      Math.abs(other.checkedAt - cached.checkedAt) <= 30 * 60_000 &&
      cached.releaseEvidence!.some((failure) => other.releaseEvidence?.includes(failure))
    );
  });
}

export async function deliverReleaseFailure(
  state: HealthState,
  key: HealthKey,
  host: ReleaseCheckHost,
  slug: string,
  attention: string,
  details: string,
): Promise<boolean> {
  if (!(await state.isCurrent())) return false;
  alertOnce(state, key, attention, details);
  try {
    const outcome = await host.failure(
      { gameId: key.game, slug, buildId: key.build, releaseId: key.release, healthDeployment: state.deployment() },
      state.notification(key).repaired === true,
    );
    process.stdout.write(`${slug} ${key.build}: confirmed live failure (${outcome.publishResult})\n`);
    if (!(await state.isCurrent())) return false;
    // The release host owns any durable repair retry after it accepts the verdict.
    state.updateNotification(key, { repaired: true, releaseQueued: false });
    return state.saveCurrent(key, { status: 'failed', details, releaseConfirmed: true });
  } catch {
    if (host.pendingLive(key.game, key.build, key.release, state.deployment()))
      state.updateNotification(key, { releaseQueued: true });
    process.stderr.write(`Game health release verdict pending for ${slug}\n`);
    return false;
  }
}

export async function recoverReleaseFailure(options: {
  state: HealthState;
  key: HealthKey;
  cached: HealthResult;
  host: ReleaseCheckHost;
  slug: string;
  attention: string;
}): Promise<'none' | 'settled' | 'pending' | 'changed'> {
  const { state, key, cached, host, slug, attention } = options;
  const details = cached.details!;
  if (!cached.releaseConfirmed) {
    if (!matchingFailure(state, key, cached)) return 'none';
    if (!(await state.saveCurrent(key, { status: 'failed', details, releaseConfirmed: true, releasePending: true })))
      return 'changed';
  } else if (!cached.releasePending) {
    return 'settled';
  }
  if (state.notification(key).releaseQueued) {
    if (host.pendingLive(key.game, key.build, key.release, state.deployment())) return 'pending';
    state.updateNotification(key, { repaired: true, releaseQueued: false });
    return (await state.saveCurrent(key, { status: 'failed', details, releaseConfirmed: true }))
      ? 'settled'
      : 'changed';
  }
  return (await deliverReleaseFailure(state, key, host, slug, attention, details)) ? 'settled' : 'pending';
}
