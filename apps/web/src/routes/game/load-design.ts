import {
  getBuildDesign,
  getDesignSnapshot,
  getOptionalPublished,
  type PublishedCapability,
  type PublishedRelease,
} from '../../features/editor/api';
import { ApiError, studioAway } from '../../lib/api/client';

/** How long an opened draft waits to hear whether it is the released build, which starts another way (#5067). */
const RELEASE_WAIT_MS = 300;

type Opened = {
  snapshot: Awaited<ReturnType<typeof getDesignSnapshot>> & { legacy?: true };
  release: PublishedCapability | undefined;
  /** The live version, where a draft was opened and the answer came in time. */
  live?: PublishedRelease;
};

type Opening = {
  gameId: string;
  branch: string;
  canInspect: boolean;
  publicPlay: boolean;
  publishedSlice: boolean;
  wantsEdit: boolean;
};

/** What the game's screen opens: the draft for somebody who may see it, the live version for everybody else. */
export async function loadGameDesign(opening: Opening): Promise<Opened> {
  const { gameId, branch, canInspect, publicPlay, publishedSlice, wantsEdit } = opening;
  if (canInspect && !publicPlay) {
    const asked = getOptionalPublished(gameId).catch(() => undefined);
    try {
      const snapshot = await getDesignSnapshot(gameId, branch);
      const live = await Promise.race([
        asked,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), RELEASE_WAIT_MS)),
      ]);
      return { snapshot, release: undefined, ...(live?.available && live.modified ? { live: live.value } : {}) };
    } catch (error) {
      // Production keeps no drafts (#3723): a link without mode=play opens the live version there. So it does while the
      // studio, which has them, doesn't answer.
      const noDraft = (error instanceof ApiError && error.status === 404) || studioAway(error);
      if (!noDraft || wantsEdit || branch !== 'main') throw error;
    }
  }
  const release = await getOptionalPublished(gameId);
  if (!release.available && publishedSlice) throw new Error('not_published');
  if (canInspect && !release.available) return { snapshot: await getDesignSnapshot(gameId, branch), release };
  if (!release.available) return { snapshot: { ...(await getDesignSnapshot(gameId, 'main')), legacy: true }, release };
  if (!release.modified || !release.value.buildId) throw new Error('not_published');
  // Production answers only a request that names the live release.
  return { snapshot: await getBuildDesign(gameId, release.value), release };
}
