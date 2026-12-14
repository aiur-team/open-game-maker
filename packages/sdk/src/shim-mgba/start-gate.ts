/**
 * Holds the emulator's start until the host's startup save restore is settled: a held boot waits for the
 * host's resume, which follows any `save.restore`; an unheld boot starts at once; a timeout bounds the wait.
 */
export function createStartGate() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let booting = true;
  let held = false;
  return {
    ready,
    paused(paused: boolean): void {
      if (paused && booting) held = true;
      if (!paused) release();
    },
    booted(timeoutMs: number): void {
      booting = false;
      if (!held) release();
      else setTimeout(release, timeoutMs);
    },
  };
}
