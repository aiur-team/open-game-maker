import { classify, type Seen } from './classify.ts';
import { compareVersion, versionKey } from './compare.ts';
import type { OwnedPack } from './inventory.ts';
import type { Observation } from './stores/common.ts';

export type RecordState = { seen: Seen; notified?: string };
export type WatchState = Record<string, RecordState>;
export async function watch(
  packs: OwnedPack[],
  state: WatchState,
  deps: {
    supports(url: string): boolean;
    check(url: string): Promise<Observation>;
    notify(pack: OwnedPack, found: Observation, version: string, previous?: RecordState): Promise<void>;
    save(state: WatchState): Promise<void>;
    report(id: string, status: string): void;
    delay(): Promise<void>;
  },
): Promise<boolean> {
  let failed = false;
  for (const pack of packs) {
    if (!pack.productUrl || !deps.supports(pack.productUrl)) {
      deps.report(pack.id, 'unknown (no supported URL)');
      continue;
    }
    try {
      const found = await deps.check(pack.productUrl);
      const previous = state[pack.id];
      const result = classify(pack.ownedVersion, previous?.seen ?? null, found);
      const effectiveVersion = found.version ?? previous?.seen.version ?? null;
      const baseVersion = effectiveVersion ? versionKey(effectiveVersion) : null;
      const versionChange = compareVersion(previous?.seen.version ?? null, found.version);
      const sameVersion =
        compareVersion(previous?.seen.version ?? null, effectiveVersion) === 0 ||
        (!previous?.seen.version && !effectiveVersion);
      const dateChange = compareVersion(previous?.seen.updated ?? null, found.updated);
      const stale =
        (versionChange !== null && versionChange < 0) || (sameVersion && dateChange !== null && dateChange < 0);
      const priorDateKey =
        baseVersion && sameVersion && previous?.notified?.startsWith(`${baseVersion} (`) ? previous.notified : null;
      const priorDateOnlyKey =
        previous?.notified &&
        previous.notified === previous.seen.updated &&
        (sameVersion || !previous.seen.version) &&
        (dateChange === 0 || !found.updated || (dateChange !== null && dateChange < 0))
          ? previous.notified
          : null;
      const version =
        baseVersion && sameVersion && dateChange !== null && dateChange > 0 && found.updated
          ? `${baseVersion} (${found.updated})`
          : priorDateKey && (dateChange === 0 || !found.updated || (dateChange !== null && dateChange < 0))
            ? priorDateKey
            : (priorDateOnlyKey ?? baseVersion ?? found.updated);
      const key = version ? versionKey(version) : null;
      const seen = {
        ...result.observation,
        version:
          versionChange !== null && versionChange < 0
            ? (previous?.seen.version ?? null)
            : (found.version ?? previous?.seen.version ?? null),
        updated:
          versionChange !== null && versionChange < 0
            ? (previous?.seen.updated ?? null)
            : versionChange !== null && versionChange > 0
              ? found.updated
              : dateChange !== null && dateChange < 0
                ? (previous?.seen.updated ?? null)
                : (found.updated ?? previous?.seen.updated ?? null),
      };
      deps.report(pack.id, result.status);
      if (!stale && result.status === 'newer available' && version && key && previous?.notified !== key) {
        await deps.notify(pack, found, version, previous);
        state[pack.id] = { seen, notified: key };
      } else state[pack.id] = { seen, ...(previous?.notified ? { notified: previous.notified } : {}) };
      await deps.save(state);
    } catch (error) {
      failed = true;
      deps.report(pack.id, `check failed (${error instanceof Error ? error.name : 'Error'})`);
    }
    await deps.delay();
  }
  return !failed;
}
