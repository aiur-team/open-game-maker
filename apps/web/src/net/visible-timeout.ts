/**
 * Like `AbortSignal.timeout`, but only time the page is visible counts (#4225). A hidden page cannot finish connecting,
 * and its player still wants the room when he comes back; the count continues from where it stopped.
 */
export function visibleTimeout(milliseconds: number): AbortSignal {
  const controller = new AbortController();
  let remaining = milliseconds;
  let started = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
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
          document.removeEventListener('visibilitychange', update);
          controller.abort(new DOMException('signal timed out', 'TimeoutError'));
        },
        Math.max(0, remaining),
      );
    }
  };
  document.addEventListener('visibilitychange', update);
  update();
  return controller.signal;
}
