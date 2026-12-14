import type { ResolvedCard } from './types.js';

/** Tagged `pov_fit` ids mapped to the pack-card camera vocabulary; orbit and fixed have no camera. */
const POV_CAMERAS: Record<string, string> = {
  iso: 'isometric',
  topdown: 'top-down',
  follow: 'third-person',
  fps: 'first-person',
  side: 'side',
};

/** An installed pack the game may ship: not quarantined or rejected, and licensed for in-game use. */
export function isGamePack(card: ResolvedCard): boolean {
  return (
    /^(?:assets-local\/)?packs\//.test(card.collection_info?.pack_manifest ?? '') &&
    card.status !== 'quarantined' &&
    card.status !== 'rejected' &&
    card.resolved.rights.uses.includes('in-game')
  );
}

/**
 * The cameras a pack supports: its pack-card `cameras`, else its tagged `pov_fit` (#1351).
 * Undefined when neither names a camera, so an empty list never reads as "supports none".
 */
export function packCameras(card: ResolvedCard): string[] | undefined {
  const cameras = card.cameras ?? card.resolved.pov_fit?.flatMap((pov) => (POV_CAMERAS[pov] ? [POV_CAMERAS[pov]] : []));
  return cameras?.length ? cameras : undefined;
}

/**
 * The settings a pack suits: its pack-card `settings`, else its tagged settings.
 * Intake writes `settings: []` when no file name matches, so an empty pack-card list falls back too (#1866).
 */
export function packSettings(card: ResolvedCard): string[] | undefined {
  const settings = card.settings?.length ? card.settings : card.resolved.settings;
  return settings?.length ? settings : undefined;
}
