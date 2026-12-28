import { REPORT_STILL_OFFSETS_MS, type ReportStillOffset } from '@ogm/contracts/bridge';

/** How far back a build that keeps this ring can answer `capture.still`. */
export const REPORT_STILL_MAX_MS = Math.max(...REPORT_STILL_OFFSETS_MS);

/** A bounded history of bitmap snapshots; encoding is deliberately deferred. */
export function createReportFrameRing(options: {
  onFrame(callback: () => void): () => void;
  snapshot(): Promise<ImageBitmap | undefined>;
  now?: () => number;
}) {
  const now = options.now ?? (() => performance.now());
  const frames: { at: number; image: ImageBitmap }[] = [];
  let last = -Infinity;
  let frozenAt: number | undefined;
  let pending: Promise<void> | undefined;
  let disposed = false;
  let generation = 0;
  let sealed = false;
  const stop = options.onFrame(() => {
    const at = now();
    if (disposed || frozenAt !== undefined || pending || at - last < 5_000) return;
    last = at;
    const snapshotGeneration = generation;
    pending = Promise.resolve()
      .then(() => options.snapshot())
      .then((image) => {
        if (!image) return;
        if (disposed || snapshotGeneration !== generation || (frozenAt !== undefined && (at > frozenAt || sealed)))
          return image.close();
        frames.push({ at, image });
        while (frames.length > REPORT_STILL_OFFSETS_MS.length) frames.shift()!.image.close();
      })
      .catch(() => undefined)
      .finally(() => {
        pending = undefined;
      });
  });
  return {
    atOffset(offset: ReportStillOffset) {
      const incident = frozenAt ?? now();
      let nextIndex = frames.length - 1;
      for (const slot of REPORT_STILL_OFFSETS_MS) {
        const target = incident - slot;
        while (nextIndex >= 0 && frames[nextIndex]!.at > target) nextIndex -= 1;
        const frame = frames[nextIndex];
        // Allow a delayed render interval without reusing one image in multiple slots.
        if (!frame || target - frame.at >= 10_000) return undefined;
        if (slot === offset) return frame;
        nextIndex -= 1;
      }
      return undefined;
    },
    settled(): Promise<void> {
      if (!pending) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          sealed = true;
          resolve();
        }, 2_000);
        void pending!.then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    pause() {
      if (frozenAt === undefined) {
        frozenAt = now();
        sealed = false;
      }
    },
    resume() {
      if (frozenAt !== undefined) generation += 1;
      frozenAt = undefined;
      sealed = false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      for (const frame of frames.splice(0)) frame.image.close();
    },
  };
}
