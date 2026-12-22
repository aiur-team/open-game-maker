/** ChatComposer.dc.html's live waveform: its nine bar heights in a 24px row. */
const BOARD_WAVE = [8, 18, 12, 22, 10, 16, 7, 14, 9];

/** The voice level scales the board's waveform. Its bars sway unless the reader asked for less motion. */
export function drawComposerWave(element: HTMLElement, level: number): void {
  const bars = element.shadowRoot?.querySelectorAll<HTMLElement>('[part="waveform"] i');
  if (!bars) return;
  const strength = Math.min(1, level * 3.2);
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const phase = performance.now() / 160;
  bars.forEach((bar, index) => {
    // composer-layout.ts shows only the last nine bars.
    const height = BOARD_WAVE[index - bars.length + BOARD_WAVE.length] ?? 0;
    const sway = still ? 1 : 0.8 + Math.sin(index * 0.9 + phase) * 0.2;
    bar.style.setProperty('--wave-bar', `${Math.max(2.4, strength * sway * height).toFixed(1)}px`);
  });
}
