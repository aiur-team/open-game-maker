import type { GameInstance, GameManifest } from '@ogm/contracts/game';

import { pointingSupport } from './editor-pointing.js';
import { sceneSupport } from './scene-load.js';

/** The flags of `ready` that apps before `ready.editor` read. They go with the last build without that list. */
export const olderFlags = <D, S>(instance: GameInstance<D, S>) => ({
  ...sceneSupport(instance),
  ...pointingSupport(instance),
});

/** What the SDK sees of a build, to say what the editor can do with it. */
type Build<D, S> = {
  manifest: Pick<GameManifest, 'capabilities'>;
  instance: GameInstance<D, S>;
  ownLoop: boolean;
  /** Pictures of this game may be taken. */
  pictures: boolean;
};

/**
 * The names in `ready.editor`. The editor offers no tool that isn't named, so a name stands for something that works:
 * a hook that exists, or a clock that is the SDK's. A game never writes the list.
 */
export function editorSupport<D, S>({ manifest, instance, ownLoop, pictures }: Build<D, S>): string[] {
  const { liveEdit, screenToWorld, tryScene, playFrom } = instance;
  /* The mode change checks the capability too. */
  const live = liveEdit && manifest.capabilities.includes('live-edit');
  const names: Record<string, unknown> = {
    live,
    project: screenToWorld,
    camera: instance.setView,
    track: instance.worldToScreen,
    pick: instance.pick,
    hold: instance.drawHeld,
    rings: instance.drawRings && instance.worldToScreen,
    arena: instance.editorArena,
    scene: instance.loadScene,
    'scene.check': instance.loadScene && instance.checkScene,
    pool: instance.loadScene && instance.rollPool,
    trail: instance.loadScene && instance.sceneTrail,
    'scene.try': instance.loadScene && tryScene,
    'scene.from': instance.loadScene && tryScene && playFrom,
    'scene.here': live && instance.sceneHere,
    action: instance.editorAction,
    test: instance.setTest,
    time: !ownLoop || instance.setTime,
    mark: instance.rewinds,
    from: playFrom && screenToWorld,
    lines: instance.lines,
    'line.show': instance.lines && instance.showLine,
    picture: pictures,
  };
  return Object.keys(names).filter((name) => names[name]);
}
