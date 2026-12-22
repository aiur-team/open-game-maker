/** Runs its callback after a silence. It stays armed when it has fired, so `refresh` starts it again until `clear`. */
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
    timer = setTimeout(callback, timeout);
  };
  return {
    refresh,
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
