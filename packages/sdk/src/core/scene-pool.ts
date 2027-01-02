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

/** How long after an answer without it a scene is asked for again, each time twice as long as the last. */
const AGAIN_MS = { first: 2000, most: 60_000 };

/**
 * For a guest whose host plays in a scene that this game doesn't have: it could not be read, or the pool is another one
 * by now. Call it for each snapshot that names one. It reads one at a time, and hands over what it found.
 */
export function sceneFinder(host: Pick<HostApi, 'scenes'>, found: (scene: PooledScene) => void) {
  let wait = AGAIN_MS.first;
  let isBusy = false;
  const find = async (scene: string) => {
    const pool = (await host.scenes?.list().catch(() => undefined)) ?? [];
    const list = async () => pool.filter((entry) => entry.scene === scene);
    const [one] = await readScenePool({ scenes: host.scenes && { ...host.scenes, list } });
    if (one) found(one);
    wait = one ? AGAIN_MS.first : Math.min(wait * 2, AGAIN_MS.most);
  };
  return (scene: string): void => {
    if (isBusy) return;
    isBusy = true;
    const pause = wait;
    void find(scene).finally(() => setTimeout(() => (isBusy = false), pause));
  };
}
