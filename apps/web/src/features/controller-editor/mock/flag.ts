/**
 * Dev flag for the round-4 controller design mock (core #3402): `?controller-mock` on the game's URL, or
 * localStorage `ogm.dev.controllerMock` set to `1`. Off, the Controls page keeps the approved editor.
 */
export function controllerDesignMock(): boolean {
  try {
    return (
      new URLSearchParams(window.location.search).has('controller-mock') ||
      window.localStorage.getItem('ogm.dev.controllerMock') === '1'
    );
  } catch {
    return false;
  }
}
