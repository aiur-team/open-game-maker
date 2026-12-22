/** Runs one at a time; a call made meanwhile runs it once more afterwards, so the last word is never missed. */
export function latestWins(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await run();
        } catch (error) {
          if (!again) throw error;
        }
      } while (again);
    })().finally(() => {
      running = undefined;
    });
    return running;
  };
}
