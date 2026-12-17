export function startupTimer(isPaused: () => boolean) {
  let pending: { callback: () => void; timeout: number } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const refresh = () => {
    stop();
    if (!pending || isPaused()) return;
    const { callback, timeout } = pending;
    timer = setTimeout(() => {
      timer = undefined;
      pending = undefined;
      callback();
    }, timeout);
  };
  return {
    refresh,
    active: () => pending !== undefined,
    arm(callback: () => void, timeout: number) {
      pending = { callback, timeout };
      refresh();
    },
    clear() {
      pending = undefined;
      stop();
    },
  };
}
