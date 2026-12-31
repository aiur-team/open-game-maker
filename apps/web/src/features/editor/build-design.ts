import { api } from '../../lib/api/client';
import type { DesignSnapshot, PublishedRelease } from './api';

/** Read the build's own design or the design saved with its snapshot or release. */
export function getBuildDesign(
  gameId: string,
  build: string | PublishedRelease,
  snapshotId?: string,
  /* `loadsAsPublished`: production's moment, whose build loads like any published one (#3738). */
): Promise<DesignSnapshot & { loadsAsPublished?: boolean }> {
  const buildId = typeof build === 'string' ? build : build.buildId;
  const releaseId = typeof build === 'string' ? undefined : build.id;
  const path = `/games/${encodeURIComponent(gameId)}/builds/${encodeURIComponent(buildId)}/design`;
  if (snapshotId) return api(`${path}?snapshot=${encodeURIComponent(snapshotId)}`);
  if (releaseId) return api(`${path}?release=${encodeURIComponent(releaseId)}`);
  return api(path);
}
