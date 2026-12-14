interface LockManagerLike {
  request<T>(name: string, options: LockOptions, callback: (lock: Lock | null) => Promise<T> | T): Promise<T>;
}

/** Locks are unavailable in opaque origins. Never retry a callback that has started. */
export async function withOptionalLock<T>(
  locks: LockManagerLike | undefined,
  name: string,
  options: LockOptions,
  callback: (lock: Lock | null) => Promise<T> | T,
): Promise<T> {
  if (!locks) return callback({} as Lock);
  let entered = false;
  try {
    return await locks.request(name, options, (lock) => {
      entered = true;
      return callback(lock);
    });
  } catch (error) {
    if (!entered && typeof error === 'object' && error !== null && 'name' in error && error.name === 'SecurityError')
      return callback({} as Lock);
    throw error;
  }
}
