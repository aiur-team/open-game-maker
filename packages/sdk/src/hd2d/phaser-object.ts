import type Phaser from 'phaser';

export function findPhaserObject(
  objects: Phaser.GameObjects.GameObject[],
  id: string,
): Phaser.GameObjects.GameObject | undefined {
  for (const object of objects) {
    if (object.name === id) return object;
    const children = (object as Phaser.GameObjects.Container).list;
    if (Array.isArray(children)) {
      const match = findPhaserObject(children, id);
      if (match) return match;
    }
  }
  return undefined;
}
