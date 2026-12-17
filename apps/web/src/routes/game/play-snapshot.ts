import { isSaveBytes, snapshotPlayLink, type SaveData } from '@ogm/contracts/browser';

import { createPlaySnapshot, getPlaySnapshot, type DesignSnapshot } from '../../features/editor/api';
import { shareInvite } from '../../features/room/share';
import { pushToast } from '../../lib/notify/slice';

/**
 * What a snapshot link did, for the review Play gate (`gm qa review-play`) to read from the app window: `restored`
 * once the game confirmed the snapshot's payload, `failed` when it could not open on the running build.
 */
export type SnapshotOpenState = { id: string; state: 'restored' | 'failed' };

declare global {
  interface Window {
    __ogmSnapshot?: SnapshotOpenState;
  }
}

export function markSnapshotOpen(id: string, state: SnapshotOpenState['state']): void {
  /* A failure stands: a later ready frame never turns it into a pass. */
  if (window.__ogmSnapshot?.id === id && window.__ogmSnapshot.state === 'failed') return;
  window.__ogmSnapshot = { id, state };
}

export function failSnapshotOpen(id: string): void {
  if (window.__ogmSnapshot?.id === id && window.__ogmSnapshot.state === 'failed') return;
  markSnapshotOpen(id, 'failed');
  pushToast('This snapshot cannot open on this version');
}

/**
 * Frame options that boot `?snapshot=<id>` (#2330): the snapshot's payload is the startup restore, in place of the
 * player's auto save. A payload one schema older goes through the game's `migrate`; anything else the SDK refuses and
 * the player is told the snapshot cannot open on this build.
 */
export function snapshotRestoreOptions(gameId: string, snapshotId: string, buildId: string, onRestored?: () => void) {
  return {
    startupRestore: async (): Promise<SaveData<unknown>> => {
      const snapshot = await getPlaySnapshot(gameId, snapshotId);
      if (snapshot.buildId !== buildId) throw new Error('snapshot_build_mismatch');
      return snapshot.save;
    },
    failStartupOnRestoreError: true,
    onStartupRestored: onRestored,
    onStartupRestoreError: () => failSnapshotOpen(snapshotId),
  };
}

/** The default name of a moment kept from the menu: the game and the local time it was kept. */
export function snapshotName(title: string | undefined, at = new Date()): string {
  const time = at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `${title?.trim() || 'Game'} · ${time}`.slice(0, 80);
}

/** Asks the running game to serialize now, stores it as a named snapshot and returns the link that reopens it. */
export async function captureSnapshot(input: {
  gameId: string;
  buildId: string;
  name: string;
  scenario?: { name: string; seed?: number };
  omitThumbnail?: boolean;
  signal?: AbortSignal;
  capture(): Promise<SaveData<unknown>>;
  sourceSnapshotId?: string;
  editorDesign?: DesignSnapshot;
  playingDesign?: DesignSnapshot;
  snapshotPermit?: string;
  origin?: string;
}): Promise<string> {
  const save = { ...(await input.capture()) };
  input.signal?.throwIfAborted();
  if (input.omitThumbnail) delete save.thumbnail;
  if (isSaveBytes(save.data)) throw new Error('binary snapshot links are unavailable');
  const snapshot = await createPlaySnapshot(input.gameId, {
    buildId: input.buildId,
    name: input.name.trim().slice(0, 80) || 'Snapshot',
    save,
    ...(input.sourceSnapshotId ? { sourceSnapshotId: input.sourceSnapshotId } : {}),
    ...(input.editorDesign ? { editorDesign: input.editorDesign } : {}),
    ...(input.playingDesign ? { playingDesign: input.playingDesign } : {}),
    ...(input.snapshotPermit ? { snapshotPermit: input.snapshotPermit } : {}),
  });
  return snapshotPlayLink(input.origin ?? window.location.origin, snapshot, input.scenario);
}

type LinkNavigator = NonNullable<Parameters<typeof shareInvite>[1]>;

/**
 * Hands the link over: the share sheet where there is one (iPhone), else the clipboard. The snapshot is stored after
 * an await, so a browser may refuse the share sheet for want of a fresh tap; the clipboard is the fallback.
 */
export async function deliverSnapshotLink(link: string, target: LinkNavigator = navigator): Promise<void> {
  try {
    if ((await shareInvite(link, target)).method === 'copy') pushToast('Link copied');
    return;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
  }
  try {
    await target.clipboard.writeText(link);
    pushToast('Link copied');
  } catch {
    pushToast('Could not copy the link');
  }
}
