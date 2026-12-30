import { getBuildDesign, getDesignSnapshot, getOptionalPublished } from '../../features/editor/api';
import { ApiError, studioAway } from '../../lib/api/client';

type Opening = {
  gameId: string;
  branch: string;
  canInspect: boolean;
  publicPlay: boolean;
  publishedSlice: boolean;
  wantsEdit: boolean;
};

/** What the game's screen opens: the draft for somebody who may see it, the live version for everybody else. */
export async function loadGameDesign({ gameId, branch, canInspect, publicPlay, publishedSlice, wantsEdit }: Opening) {
  if (canInspect && !publicPlay) {
    try {
      return { snapshot: await getDesignSnapshot(gameId, branch), release: undefined };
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
