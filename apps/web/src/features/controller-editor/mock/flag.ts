/**
 * Dev flag for the controller design mock (rounds 4 and 5) (core #3402): `?controller-mock` on the game's URL, or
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
