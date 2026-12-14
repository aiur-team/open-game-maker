/** Count shell animation callbacks over three seconds, even when no frame arrives. */
export function samplePlayFrames(): Promise<number> {
  return new Promise((resolve) => {
    const started = performance.now();
    let count = 0;
    let done = false;
    const frame = () => {
      count += 1;
      if (!done) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    setTimeout(() => {
      done = true;
      resolve(Math.floor((count * 3_000) / (performance.now() - started)));
    }, 3_000);
  });
}

export function classifyPlayFrameRate(
  count: number | undefined,
  measurementFailed = false,
  definitiveFailure = false,
): string | undefined {
  if (definitiveFailure) return undefined;
  if (measurementFailed) return 'inconclusive: host frame rate could not be measured';
  return count !== undefined && count < 10
    ? `inconclusive: host frame starvation (shell ${count} frames in 3 s)`
    : undefined;
}

export const RENDERER_STARVED = 'inconclusive: renderer starved (software compositing)';
export const FRAME_BUDGET_MS = 1_000;

/**
 * Wait up to `limitMs` for two animation frames at most `budgetMs` apart. Playwright's tap needs consecutive frames to
 * call an element stable; software WebKit drawing backdrop-filter can fire one every ~10 s (Open-Games #1493).
 */
export function waitForFrameBudget([limitMs, budgetMs]: [number, number]): Promise<{ met: boolean; gaps: number[] }> {
  return new Promise((resolve) => {
    const gaps: number[] = [];
    let last: number | undefined;
    let done = false;
    const finish = (met: boolean) => {
      done = true;
      resolve({ met, gaps });
    };
    const frame = (now: number) => {
      if (done) return;
      if (last !== undefined) {
        gaps.push(Math.round(now - last));
        if (now - last <= budgetMs) return finish(true);
      }
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    setTimeout(() => {
      if (done) return;
      /* The wait since the last frame (or since the start, with none) is a gap too. */
      gaps.push(last === undefined ? limitMs : Math.round(performance.now() - last));
      finish(false);
    }, limitMs);
  });
}

export function rendererStarvedLine(gaps: readonly number[], limitMs: number): string {
  return `${RENDERER_STARVED}: no two animation frames within ${FRAME_BUDGET_MS} ms over ${Math.round(limitMs / 1000)} s (frame gaps ${gaps.join(', ')} ms)`;
}

/**
 * Turn off backdrop-filter in every frame of the check's browser. Software WebKit drawing it on a loaded host starves
 * animation frames, so no tap settles and no verdict is reached (#2131). Only the check's browser changes: the
 * published game and shell keep their glass, and the stills show it flat.
 */
export function disableBackdropFilter(): void {
  const add = () => {
    const style = document.createElement('style');
    style.textContent = '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}';
    document.documentElement.append(style);
  };
  if (document.documentElement) return add();
  new MutationObserver((_, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    add();
  }).observe(document, { childList: true });
}

/** The WebGL renderer the check's browser drew with (a software rasterizer on a host without a GPU), or null. */
export function webglRenderer(): string | null {
  const gl = document.createElement('canvas').getContext('webgl');
  if (!gl) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return typeof name === 'string' ? name.slice(0, 120) : null;
}
