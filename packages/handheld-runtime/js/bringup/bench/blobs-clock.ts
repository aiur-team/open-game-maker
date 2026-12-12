export function createBlobsClock(readMHz: () => number | null, emulated: boolean) {
  let observedMHz: number | null | undefined;

  function sample(): void {
    if (emulated || observedMHz === null) return;
    const currentMHz = readMHz();
    observedMHz = currentMHz === null ? null : Math.max(observedMHz ?? currentMHz, currentMHz);
  }

  return {
    sample,
    get clockMHz(): number | null {
      return observedMHz == null ? null : Math.ceil(observedMHz);
    },
  };
}
