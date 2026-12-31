const jobLocks = new Map<string, Promise<void>>();

/** Settles once no upload or publish runs any more, so a stopping API can let them finish (#3694); null when none does. */
export function publishesIdle(): Promise<void> | null {
  if (jobLocks.size === 0) return null;
  return Promise.all(jobLocks.values()).then(() => publishesIdle() ?? undefined);
}

export async function withJobLock<T>(jobId: string, operation: () => Promise<T>): Promise<T> {
  const previous = jobLocks.get(jobId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  jobLocks.set(jobId, current);
  await previous;
  try {
    return await operation();
  } finally {
    if (jobLocks.get(jobId) === current) jobLocks.delete(jobId);
    release();
  }
}
