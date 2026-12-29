import { onDrawnFrame } from '../three/drawn-frame.js';

type Frame = { at: number; image: ImageBitmap };
type OnFrame = (callback: () => void) => () => void;
type Snapshot = () => Promise<ImageBitmap | undefined>;

/** How long a frame may take to come: a game that skips drawing one draws the next. */
const WAIT_MS = 2_000;

/**
 * Every frame of the page, for a game whose own engine draws without telling the SDK, also while it is paused. A new
 * resize observer reports once after all of the frame's animation callbacks and before the page is painted, so the
 * game has drawn by then, however late it asked for its frame, and a WebGL canvas still holds the picture.
 */
export function onPageFrame(callback: () => void): () => void {
  const drawn = new ResizeObserver(() => {
    drawn.disconnect();
    callback();
  });
  let request = requestAnimationFrame(function frame() {
    request = requestAnimationFrame(frame);
    drawn.observe(document.documentElement);
  });
  return () => {
    cancelAnimationFrame(request);
    drawn.disconnect();
  };
}

/** The frames to take a report's picture from: the page's for a game with its own engine, else those the SDK draws. */
export function reportFrames(runtime: Parameters<typeof onDrawnFrame>[0], ownLoop = false): OnFrame {
  return ownLoop ? onPageFrame : (callback) => onDrawnFrame(runtime, callback);
}

/**
 * One picture of the game as it is now, for play without the ring of report frames (#4335). It joins the frame's
 * callbacks only when asked, so it runs after the game's own drawing, while a WebGL canvas still holds the picture.
 */
function takeReportFrame(onFrame: OnFrame, snapshot: Snapshot): Promise<Frame | undefined> {
  return new Promise((resolve) => {
    let taking = false;
    let late = false;
    const finish = (frame?: Frame) => {
      clearTimeout(timer);
      stop();
      resolve(frame);
    };
    const timer = setTimeout(() => {
      late = true;
      if (!taking) finish();
    }, WAIT_MS);
    const stop = onFrame(() => {
      if (taking) return;
      taking = true;
      const at = performance.now();
      void snapshot()
        .catch(() => undefined)
        .then((image) => {
          taking = false;
          if (image) finish({ at, image });
          else if (late) finish();
        });
    });
  });
}

/** The picture that report requests waiting together share. Closed once none waits. */
export function createReportPicture(onFrame: OnFrame, snapshot: Snapshot) {
  let shared: Promise<Frame | undefined> | undefined;
  return {
    take: () => (shared ??= takeReportFrame(onFrame, snapshot)),
    release() {
      void shared?.then((frame) => frame?.image.close());
      shared = undefined;
    },
  };
}
