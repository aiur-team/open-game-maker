/**
 * One change of the game loading bar: its percent, or null while no loading layer is on screen. A null after the bar
 * was shown carries whether the game frame was ready, since the layer also leaves when the frame fails.
 */
export type LoadBarSample = { at: number; value: number | null; ready?: boolean };

export type LoadBarVerdict = {
  verdict: 'pass' | 'fail';
  /** From the bar appearing to the loading layer leaving, in ms; null when either never happened. */
  durationMs: number | null;
  /** Every percent the bar showed, in order. */
  values: number[];
  failure?: string;
};

/** A load shorter than this may jump straight to 100 % without anyone seeing a still bar. */
export const LOAD_BAR_MIN_MOVE_MS = 2_000;
/** The bar must first move before this share of the load has passed; moving only at the very end is a jump. */
export const LOAD_BAR_LATEST_FIRST_MOVE = 0.9;

/**
 * Runs in the app page before its scripts: records each change of the game loading bar's percent. Scoped to the game
 * loading layer, so the games list's own bar never counts.
 */
export function recordLoadBar(): void {
  const samples: { at: number; value: number | null; ready?: boolean }[] = [];
  Object.defineProperty(window, '__ogmLoadBar', { value: samples });
  let last: number | null | undefined;
  const read = () => {
    const bar = document.querySelector('.game-loading-layer [role="progressbar"]');
    // A neutral layer hides the bar until its art is ready; the player sees nothing move there.
    if (bar?.closest('.game-loading-layer.is-neutral')) return;
    const value = bar ? Number(bar.getAttribute('aria-valuenow')) : null;
    if (value === last) return;
    last = value;
    if (value !== null) samples.push({ at: performance.now(), value });
    else {
      const host = window as unknown as { __ogmHost?: { game?: { bridgeState?: string } } };
      samples.push({ at: performance.now(), value, ready: host.__ogmHost?.game?.bridgeState === 'ready' });
    }
  };
  new MutationObserver(read).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-valuenow', 'class'],
  });
}

/**
 * A load passes when the bar showed a value between 0 and 100 before the last tenth of the load, or was over too fast
 * to judge. A bar that sits still and then jumps to the end tells the player nothing about a long load, so it fails;
 * so does a layer that leaves without a ready game frame.
 */
export function judgeLoadBar(samples: readonly LoadBarSample[], minMoveMs = LOAD_BAR_MIN_MOVE_MS): LoadBarVerdict {
  const start = samples.findIndex((sample) => sample.value !== null);
  if (start < 0)
    return { verdict: 'fail', durationMs: null, values: [], failure: 'the game loading bar never appeared' };
  const endIndex = samples.findIndex((sample, index) => index > start && sample.value === null);
  const shown = samples.slice(start, endIndex < 0 ? undefined : endIndex);
  const values = shown.map((sample) => sample.value!);
  if (endIndex < 0)
    return {
      verdict: 'fail',
      durationMs: null,
      values,
      failure: `the game never finished loading; the bar stopped at ${values.at(-1)} %`,
    };
  const durationMs = Math.round(samples[endIndex]!.at - samples[start]!.at);
  if (samples[endIndex]!.ready === false)
    return {
      verdict: 'fail',
      durationMs,
      values,
      failure: `the loading screen closed without a ready game; the bar stopped at ${values.at(-1)} %`,
    };
  const firstMove = shown.find((sample) => sample.value! > 0 && sample.value! < 100);
  if (
    durationMs < minMoveMs ||
    (firstMove && firstMove.at - samples[start]!.at <= durationMs * LOAD_BAR_LATEST_FIRST_MOVE)
  )
    return { verdict: 'pass', durationMs, values };
  return {
    verdict: 'fail',
    durationMs,
    values,
    failure: `the bar did not move until the end of a ${(durationMs / 1000).toFixed(1)} s load: it showed ${values.join(' % then ')} %`,
  };
}
