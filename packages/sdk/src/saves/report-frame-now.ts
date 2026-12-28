/** How long a frame may take to come: a game that skips drawing one draws the next. */
const WAIT_MS = 2_000;

/**
 * One picture of the game as it is now, for play without the ring of report frames (#4335). It joins the frame's
 * callbacks only when asked, so it runs after the game's own drawing, while a WebGL canvas still holds the picture.
 */
export function takeReportFrame(
  onFrame: (callback: () => void) => () => void,
  snapshot: () => Promise<ImageBitmap | undefined>,
): Promise<{ at: number; image: ImageBitmap } | undefined> {
  return new Promise((resolve) => {
    let taking = false;
    let late = false;
    const finish = (frame?: { at: number; image: ImageBitmap }) => {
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
