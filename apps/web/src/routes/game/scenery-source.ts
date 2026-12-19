import { getScenerySource, type ScenerySource } from '../../features/editor/api';
import { ApiError } from '../../lib/api/client';

/** A game without a checkout, such as a New Game whose creation failed, has no scenery yet: it opens on an empty scene. */
export const NO_SCENERY_SOURCE: ScenerySource = {
  scene: {
    version: 1,
    items: [],
    terrain: [],
    lighting: 'warm-forest',
    camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
  },
  assets: [],
};

export async function loadScenerySource(gameId: string, branch: string, buildId?: string): Promise<ScenerySource> {
  if (buildId) return getScenerySource(gameId, branch, buildId);
  try {
    return await getScenerySource(gameId, branch);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && notCreated(error.body)) return NO_SCENERY_SOURCE;
    throw error;
  }
}

function notCreated(body: unknown): boolean {
  return typeof body === 'object' && body !== null && (body as { error?: unknown }).error === 'game_not_created';
}
