import { describe, expect, it } from 'vitest';

import { isGamePack, packCameras, packSettings } from '../src/pack-scene.js';
import type { ResolvedCard } from '../src/types.js';

function card(fields: Partial<ResolvedCard> = {}, resolved: Partial<ResolvedCard['resolved']> = {}): ResolvedCard {
  return {
    id: 't1:keep@1',
    status: 'tagged',
    collection_info: { pack_manifest: 'packs/keep/1/pack.json' },
    ...fields,
    resolved: { rights: { uses: ['in-game'] }, ...resolved },
  } as unknown as ResolvedCard;
}

// The New Game form and `gm packs search` both read these, so a choice the form offers is one the builder can find.
describe('pack scene metadata', () => {
  it('prefers the pack card fields over the tagged ones', () => {
    const keep = card({ cameras: ['side'], settings: ['castle'] }, { pov_fit: ['iso'], settings: ['forest'] });
    expect(packCameras(keep)).toEqual(['side']);
    expect(packSettings(keep)).toEqual(['castle']);
  });

  it('falls back to the tagged pov fit and settings', () => {
    const keep = card({}, { pov_fit: ['iso', 'orbit', 'fps'], settings: ['fantasy'] });
    expect(packCameras(keep)).toEqual(['isometric', 'first-person']);
    expect(packSettings(keep)).toEqual(['fantasy']);
  });

  it('reports no cameras rather than an empty list, so a pack never rules every camera out', () => {
    expect(packCameras(card({}, { pov_fit: ['orbit', 'fixed'] }))).toBeUndefined();
    expect(packCameras(card({ cameras: [] }))).toBeUndefined();
    expect(packSettings(card({ settings: [] }))).toBeUndefined();
  });

  // Intake leaves `settings: []` on packs whose file names name no setting (Hivemind); their tagged settings must still dim New Game worlds.
  it('falls back to the tagged settings when the pack card lists none', () => {
    expect(packSettings(card({ settings: [] }, { settings: ['horror', 'fantasy'] }))).toEqual(['horror', 'fantasy']);
  });

  it('only counts installed packs cleared for in-game use', () => {
    expect(isGamePack(card())).toBe(true);
    expect(isGamePack(card({ status: 'quarantined' }))).toBe(false);
    expect(
      isGamePack(card({ collection_info: { pack_manifest: 'inspiration/keep.json' } } as Partial<ResolvedCard>)),
    ).toBe(false);
    expect(isGamePack(card({}, { rights: { uses: ['vision-input'] } } as Partial<ResolvedCard['resolved']>))).toBe(
      false,
    );
  });
});
