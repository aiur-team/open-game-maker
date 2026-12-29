import type { Hd2dTarget } from './create.js';
import { findPhaserObject } from './phaser-object.js';

/** The scene object `focus.hero` names. */
export function findHero(target: Hd2dTarget, id: string | undefined) {
  if (id === undefined) return undefined;
  return 'three' in target
    ? target.three.scene.getObjectByName(id)
    : findPhaserObject(target.phaser.scene.children.list, id);
}
