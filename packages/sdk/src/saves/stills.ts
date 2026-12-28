import { createReportViewHold, encodeReportFrame } from './report-frame-encoding.js';
import { snapshotReportFrame } from './thumbnail.js';

/** A game that draws nothing for this long answers with no picture. */
const WAIT_MS = 1_000;

/**
 * A picture of the game as it is now: the second frame it draws from here on, so that a change made just before is in
 * it. The newest picture kept for reports can be five seconds old.
 */
export async function freshStill(game: {
  onFrame(callback: () => void): () => void;
  snapshot(): Promise<ImageBitmap | undefined>;
}): Promise<{ image: string; fallback: boolean } | undefined> {
  const frame = await new Promise<ImageBitmap | undefined>((resolve) => {
    let drawn = 0;
    const stop = game.onFrame(() => {
      drawn += 1;
      if (drawn !== 2) return;
      done();
      /* In this very frame: a drawing buffer is empty after it. */
      game.snapshot().then(resolve, () => resolve(undefined));
    });
    const done = () => {
      clearTimeout(timer);
      stop();
    };
    const timer = setTimeout(() => {
      done();
      resolve(undefined);
    }, WAIT_MS);
  });
  if (!frame) return undefined;
  try {
    return await encodeReportFrame(frame, createReportViewHold(frame));
  } finally {
    frame.close();
  }
}

/** Answers the host's `fresh` stills once the game runs, if this host may ask for them. */
export function createFreshStills(
  isOn: boolean,
  send: (type: 'capture.frame', payload: { image?: string; fallback?: boolean }, replyTo: string) => void,
) {
  let take: (() => ReturnType<typeof freshStill>) | undefined;
  return {
    isOn,
    start(onFrame: (callback: () => void) => () => void) {
      if (isOn) take = () => freshStill({ onFrame, snapshot: snapshotReportFrame });
    },
    async answer(id: string) {
      const still = await take?.().catch(() => undefined);
      try {
        send('capture.frame', still ?? {}, id);
      } catch {
        /* A closed bridge cannot receive a late picture. */
      }
    },
  };
}

/** The answer to a report's `capture.still`: the kept picture with the view held as it was, or none. */
export async function reportStill(
  capture: { image: ImageBitmap; at: number } | undefined,
  viewHold: () => (() => () => void) | undefined,
) {
  if (!capture) return {};
  const still = await encodeReportFrame(capture.image, () => {
    const hold = viewHold();
    if (!hold) throw new Error('incident view unavailable');
    return hold();
  });
  return still ? { ...still, capturedAt: capture.at } : {};
}
