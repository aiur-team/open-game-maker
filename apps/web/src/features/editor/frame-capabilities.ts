import type { MountGameFrameOptions } from './frame';
import { SCENE_CAPABILITIES } from './frame-scenes';

/** What the app offers the game in this frame. A game ignores the ones that it doesn't know. */
export function frameCapabilities(options: MountGameFrameOptions): string[] {
  return [
    ...SCENE_CAPABILITIES,
    'events.achievement',
    /* How its fights end, for the editor's chat. One frame serves Play and Edit, so it is offered in both. */
    'events.analytics',
    /* The game reports a shared game option the player changed in game; the player's latest pick wins (#4500). */
    'events.gameOption',
    ...(options.roomRequests && options.onRoomMessage ? ['multiplayer'] : []),
    ...(options.hostBack ? ['host.back'] : []),
    ...(options.onPauseRequest ? ['host.pause', 'host.menuResume'] : []),
    ...(options.runOptions ? ['host.runOptions'] : []),
    /*
     * The player pressed Restart. A game that knows this begins a new run and takes only what outlives a run (best
     * scores, settings) from the startup save. Any other game opens that save as usual.
     */
    ...(options.restart ? ['host.restart'] : []),
  ];
}
