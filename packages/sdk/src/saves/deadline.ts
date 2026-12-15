export async function withSaveDeadline<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  active?: Set<AbortController>,
): Promise<T> {
  const controller = new AbortController();
  active?.add(controller);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    return await Promise.race([
      work(controller.signal),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(new Error(timedOut ? 'save request timed out' : 'save request aborted')),
          { once: true },
        );
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    active?.delete(controller);
  }
}
