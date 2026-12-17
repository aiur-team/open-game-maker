/** One change of the game loading bar: its percent, or null while no loading layer is on screen. */
export type LoadBarSample = { at: number; value: number | null };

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

/**
 * Runs in the app page before its scripts: records each change of the game loading bar's percent. Scoped to the game
 * loading layer, so the games list's own bar never counts.
 */
export function recordLoadBar(): void {
  const samples: { at: number; value: number | null }[] = [];
  Object.defineProperty(window, '__ogmLoadBar', { value: samples });
  let last: number | null | undefined;
  const read = () => {
    const bar = document.querySelector('.game-loading-layer [role="progressbar"]');
    const value = bar ? Number(bar.getAttribute('aria-valuenow')) : null;
    if (value === last) return;
    last = value;
    samples.push({ at: performance.now(), value });
  };
  new MutationObserver(read).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['aria-valuenow'],
  });
}

/**
 * A load passes when the bar showed a value between 0 and 100 before it finished, or was over too fast to judge.
 * A bar that sits still and then jumps to the end tells the player nothing about a long load, so it fails.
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
  if (durationMs < minMoveMs || values.some((value) => value > 0 && value < 100))
    return { verdict: 'pass', durationMs, values };
  return {
    verdict: 'fail',
    durationMs,
    values,
    failure: `the bar did not move during a ${(durationMs / 1000).toFixed(1)} s load: it showed only ${values.join(' % then ')} %`,
  };
}
