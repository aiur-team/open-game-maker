/** Keep the last successful value while a changed input refreshes in the background. */
export function staleCache<T>(build: () => Promise<T>, version: () => Promise<string>, resignMs: number) {
  let cached: { value: T; version: string; at: number } | undefined;
  let pending: Promise<T> | undefined;

  const refresh = (key: string): Promise<T> => {
    if (!pending) {
      pending = Promise.resolve()
        .then(build)
        .then((value) => {
          cached = { value, version: key, at: Date.now() };
          return value;
        })
        .finally(() => {
          pending = undefined;
        });
    }
    return pending;
  };
  const get = async () => {
    let key: string;
    try {
      key = await version();
    } catch (error) {
      if (cached) return { value: cached.value, stale: true };
      throw error;
    }
    const stale = !!cached && (cached.version !== key || Date.now() - cached.at > resignMs);
    if (!cached) return { value: await refresh(key), stale: false };
    if (stale) void refresh(key).catch(() => {});
    return { value: cached.value, stale };
  };
  return {
    warm: async () => {
      await get();
    },
    get,
  };
}
