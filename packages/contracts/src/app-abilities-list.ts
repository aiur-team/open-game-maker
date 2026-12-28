/**
 * Abilities this app version supports for games. Written into `/ogm-build.json` and checked against a game
 * manifest's `appAbilities` before publishing.
 */
export const APP_ABILITIES = [
  'textEntry.touch',
  'host.textEntry',
  'host.pause',
  'host.menuResume',
  'host.runOptions',
  'host.back',
  'host.restart',
  'host.pointerControls.v1',
  'host.pointerTouch.v1',
  'host.touchSurface.v1',
] as const;

export type AppAbility = (typeof APP_ABILITIES)[number];
