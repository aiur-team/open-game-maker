import { OWNED_DATA_PLAY, REPORT_PICTURE } from '@ogm/contracts/owned-data';
import type { SaveData } from '@ogm/contracts/game';

import { REPORT_STILL_MAX_MS } from '../saves/report-frame-ring.js';

export interface SaveFlushOptions {
  /** @internal Allow an external session to flush the save machine before teardown. */
  onSaveFlushReady?(flush: (acknowledge: () => void) => void): void;
  /** @internal Let external games flush their final save before disposal. */
  onLifecycleDispose?(dispose: () => void): void;
  /** @internal Prepare an imported game for its final host capture. */
  onClosingCapture?(): void;
  /** @internal Prevent a resumed host frame from restarting a closing external game. */
  isClosing?(): boolean;
  /** @internal Track native work as soon as it is queued, before its first microtask. */
  onNativeSavePendingChange?(pending: number): void;
}

/** Serialize native save operations so capture, restore and migration cannot overlap. */
export function createNativeSaveOperations(options: SaveFlushOptions = {}) {
  let operation: Promise<void> = Promise.resolve();
  let pending = 0;
  return {
    registerFlush<T extends (acknowledge: () => void) => void>(flush: T): T {
      options.onSaveFlushReady?.(flush);
      return flush;
    },
    get pending() {
      return pending;
    },
    run<T>(work: () => Promise<T> | T): Promise<T> {
      pending += 1;
      options.onNativeSavePendingChange?.(pending);
      const next = operation.then(work).finally(() => {
        pending -= 1;
        options.onNativeSavePendingChange?.(pending);
      });
      operation = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}

function redactSaveForHost<T extends SaveData<unknown>>(save: T, ownedData: boolean): T {
  if (!ownedData || save.thumbnail === undefined) return save;
  const nativeSave = { ...save };
  delete nativeSave.thumbnail;
  return nativeSave;
}

/** Imported games own their data and must not disclose their frames to the host. */
export function savePrivacy(capabilities: string[], isMini: boolean) {
  const ownedData = capabilities.includes(OWNED_DATA_PLAY);
  const canCaptureFrames = !isMini && !ownedData;
  /* The host keeps the ring of frames off (#4335), but a bug report may ask for one picture. */
  const canTakePicture = !isMini && ownedData && capabilities.includes(REPORT_PICTURE);
  return {
    canCaptureFrames,
    canTakePicture,
    /** The editor may ask for one too. */
    pictures: canCaptureFrames || canTakePicture,
    /** What `ready` says about report pictures. */
    reportSupport: isMini
      ? {}
      : {
          reportCaptureAsync: canCaptureFrames || canTakePicture,
          reportStillMaxMs: canTakePicture ? 0 : REPORT_STILL_MAX_MS,
        },
    saveForHost: <T extends SaveData<unknown>>(save: T): T => redactSaveForHost(save, ownedData),
  };
}
