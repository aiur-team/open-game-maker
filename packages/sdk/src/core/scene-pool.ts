import type { HostApi, SceneDoc, SceneRef } from '@ogm/contracts';

/** A scene the creator put into the game, and the revision it was read from. */
export interface PooledScene {
  from: SceneRef;
  doc: SceneDoc;
}

/** Reads the game's pool. A scene that can't be had is left out, and a host without a pool has none. */
export async function readScenePool({ scenes }: Pick<HostApi, 'scenes'>): Promise<PooledScene[]> {
  const pool = (await scenes?.list().catch(() => undefined)) ?? [];
  const read = async ({ scene, rev, hash }: SceneRef): Promise<PooledScene> => {
    const from = { scene, rev, hash };
    return { from, doc: (await scenes!.read(from)).doc };
  };
  const found = await Promise.all(pool.map((entry) => read(entry).catch(() => undefined)));
  return found.filter((one) => one !== undefined);
}
