import type { ResolvedCard } from '@ogm/asset-cards';
import { rightsForCard } from '@ogm/asset-cards/lock-entry';
import type { AssetsLock, LockEntry } from '@ogm/contracts';

import { exportBlockers, exportSourceIds, type ExportMode, type ExportSource } from '../../../assets-export/plan.js';
import type { LockRights, Refusal } from '../../../rules.js';
import { currentSourceIds, isLibrarySource, type readAssetLibrary } from './library.js';
import { exportRefusal } from './refusals.js';

export function librarySourceIds(lock: AssetsLock): Set<string> {
  return new Set(lock.assets.flatMap(exportSourceIds).filter(isLibrarySource));
}

export function createExportCheck(
  lock: AssetsLock,
  mode: ExportMode,
  sourceIds: Set<string>,
  library: Awaited<ReturnType<typeof readAssetLibrary>>,
) {
  const currentRightsById = new Map<string, LockRights>();
  const currentSources = new Map<string, ExportSource>();

  async function recordSource(id: string, card: ResolvedCard): Promise<boolean> {
    if (currentSources.has(id)) return true;
    if (!library.assetsRoot) return false;
    const derivedFrom = await currentSourceIds(library.assetsRoot, card).catch(() => null);
    if (derivedFrom === null) return false;
    for (const source of derivedFrom.filter(isLibrarySource)) sourceIds.add(source);
    currentSources.set(id, {
      status: library.blockedCollectionStatus(card) ?? card.status,
      license: card.resolved.license,
      rights: currentRightsById.get(id) ?? rightsForCard(card, library.collections),
      derivedFrom,
    });
    return true;
  }

  async function checkEntry(entry: LockEntry, card: ResolvedCard, currentRights?: LockRights): Promise<Refusal[]> {
    if (currentRights) currentRightsById.set(entry.id, currentRights);
    const refusals: Refusal[] = [];
    const collectionStatus = library.blockedCollectionStatus(card);
    if (collectionStatus) refusals.push(exportRefusal(entry, `Collection status is ${collectionStatus}`));
    if (entry.meta?.generated && card.generated?.method !== entry.meta.generated.method) {
      refusals.push(exportRefusal(entry, 'Current card is missing the generated provenance recorded in the lock'));
    }
    if (card.generated) {
      const recordedSources = new Set(exportSourceIds(entry));
      const unrecordedSource = card.generated.derived_from.find((id) => !recordedSources.has(id));
      if (unrecordedSource) {
        refusals.push(exportRefusal(entry, `Current source ${unrecordedSource} is missing from the lock; refresh it`));
      }
    }
    if (!(await recordSource(entry.id, card))) {
      refusals.push(exportRefusal(entry, 'Current sprite recipe sources could not be verified'));
    }
    return refusals;
  }

  async function finish(): Promise<Refusal[]> {
    // Recording a source can append more ancestors to this set while we walk it.
    for (const id of sourceIds) {
      if (currentSources.has(id)) continue;
      const card = await library.findExportCard(id, true);
      if (!card) continue;
      await recordSource(id, card);
    }
    const refusals: Refusal[] = [];
    if (library.unreadable) {
      refusals.push({
        code: 'rights',
        rule: 'export',
        id: 'asset library',
        detail: 'the current asset library could not be read',
      });
    }
    const pathsById = new Map(lock.assets.map((entry) => [entry.id, entry.path]));
    for (const blocker of exportBlockers(lock, mode, { currentRights: currentRightsById, currentSources })) {
      refusals.push({
        code: 'rights',
        rule: 'export',
        id: blocker.id,
        path: pathsById.get(blocker.id)!,
        detail: `${blocker.pack} ${blocker.license}: ${blocker.reason}`,
      });
    }
    return refusals;
  }

  return { checkEntry, finish };
}
