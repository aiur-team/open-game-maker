import { createReportViewHold, encodeReportFrame, reportViewHeld } from '../saves/report-frame-encoding.js';
import { snapshotReportFrame } from '../saves/thumbnail.js';
import { linkedHd2d, watchHd2d } from './hd2d-link.js';

const CAPTURE_TIMEOUT_MS = 12_000;

type FreshStill = { image: string; fallback: boolean; capturedAt: number };

/** Capture the next drawn frame without reading or changing the incident history. */
export function createFreshStillCapture(options: { holdInput(): void; releaseInput(): void }) {
  const pending = new Set<() => void>();
  let disposed = false;

  return {
    get disposed() {
      return disposed;
    },
    capture(): Promise<FreshStill | undefined> {
      if (disposed) return Promise.resolve(undefined);
      for (const cancel of pending) cancel();
      const link = linkedHd2d();
      if (!link?.onRendered) return Promise.resolve(undefined);
      return new Promise<FreshStill | undefined>((resolve) => {
        let finished = false;
        let started = false;
        let stop: (() => void) | undefined;
        let stopWatching: (() => void) | undefined;
        let image: ImageBitmap | undefined;
        let release: (() => void) | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined = undefined;
        const finish = (result?: FreshStill) => {
          if (finished) return;
          finished = true;
          stop?.();
          stopWatching?.();
          clearTimeout(timer);
          pending.delete(cancel);
          try {
            release?.();
          } finally {
            image?.close();
            resolve(result);
          }
        };
        const cancel = () => finish();
        timer = setTimeout(cancel, CAPTURE_TIMEOUT_MS);
        pending.add(cancel);
        try {
          stopWatching = watchHd2d(cancel);
          stop = link.onRendered!(() => {
            if (started || finished) return;
            started = true;
            stop?.();
            stop = undefined;
            const capturedAt = performance.now();
            if (reportViewHeld()) return finish();
            // Begin copying the rendered canvases in this draw's task.
            let snapshot: Promise<ImageBitmap | undefined>;
            try {
              snapshot = snapshotReportFrame();
            } catch {
              finish();
              return;
            }
            void snapshot.then(
              async (bitmap) => {
                if (finished) {
                  bitmap?.close();
                  return;
                }
                if (!bitmap) return finish();
                image = bitmap;
                try {
                  const encoded = await encodeReportFrame(bitmap, () => {
                    if (finished) throw new Error('capture canceled');
                    const held = createReportViewHold(bitmap, options.holdInput, options.releaseInput)();
                    release = () => {
                      release = undefined;
                      held();
                    };
                    return release;
                  });
                  finish(encoded ? { ...encoded, capturedAt } : undefined);
                } catch {
                  finish();
                }
              },
              () => finish(),
            );
          });
        } catch {
          finish();
        }
      });
    },
    dispose() {
      disposed = true;
      for (const cancel of pending) cancel();
    },
  };
}
