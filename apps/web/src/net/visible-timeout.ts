/**
 * Like `AbortSignal.timeout`, but only time the page is visible counts (#4225). A hidden page cannot finish connecting,
 * and its player still wants the room when he comes back; the count continues from where it stopped. Call `stop` once
 * the work is over, or a hidden page keeps the listener until it is shown again.
 */
export function visibleTimeout(milliseconds: number): { signal: AbortSignal; stop(): void } {
  const controller = new AbortController();
  let remaining = milliseconds;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', update);
  };
  const update = () => {
    if (document.visibilityState === 'hidden') {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      remaining -= performance.now() - started;
    } else if (timer === undefined) {
      started = performance.now();
      timer = setTimeout(
        () => {
          stop();
          controller.abort(new DOMException('signal timed out', 'TimeoutError'));
        },
        Math.max(0, remaining),
      );
    }
  };
  document.addEventListener('visibilitychange', update);
  update();
  return { signal: controller.signal, stop };
}
