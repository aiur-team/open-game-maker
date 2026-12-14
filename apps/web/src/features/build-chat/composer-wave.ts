export function drawComposerWave(element: HTMLElement, level: number): void {
  const bars = element.shadowRoot?.querySelectorAll<HTMLElement>('[part="waveform"] i');
  if (!bars) return;
  const phase = performance.now() / 160;
  bars.forEach((bar, index) => {
    const envelope = 0.25 + (Math.sin(index * 0.9 + phase) + 1) * 0.3;
    const height = Math.max(0.1, Math.min(1, level * envelope * 3.2));
    bar.style.transform = `scaleY(${height.toFixed(2)})`;
  });
}
