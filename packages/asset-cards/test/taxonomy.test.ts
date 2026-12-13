import { describe, expect, it } from 'vitest';

import { classifyTaxonomy, taxonomyTree } from '../src/taxonomy.js';
import { cardTaxonomy } from '../src/taxonomy-card.js';
import type { ResolvedCard } from '../src/types.js';

describe('asset taxonomy', () => {
  it('classifies nested visual subkinds by their top-level category', () => {
    expect(classifyTaxonomy({ id: 'tile', pack: 'p', kind: 'sprite', subkind: 'tile/terrain' }).content).toBe(
      'environment',
    );
  });

  it('keeps a pixel-art view separate from the SmallScaleInt family', () => {
    expect(
      classifyTaxonomy({
        id: 'sprite',
        pack: 'ssi',
        kind: 'sprite',
        subkind: 'character',
        styleFamily: 'isometric-2d',
        set: 'smallscaleint',
        pixelArt: true,
        drawnView: 'topdown',
        license: 'CC0-1.0',
      }),
    ).toMatchObject({
      type: 'visual',
      look: 'pixel-art',
      family: 'smallscaleint',
      content: 'characters',
      views: ['topdown'],
      cameras: [],
      license: 'CC0-1.0',
    });
  });

  it('migrates an unambiguous legacy isometric label to a pixel-art view', () => {
    const legacy = { id: 'one', pack: 'p', kind: 'sprite', styleFamily: 'isometric-2d', pixelArt: true };
    expect(classifyTaxonomy(legacy)).toMatchObject({ family: null, views: ['iso'] });
    expect(classifyTaxonomy({ ...legacy, pov: ['iso', 'topdown'] }).views).toEqual([]);
    expect(classifyTaxonomy({ ...legacy, drawnView: 'topdown' }).views).toEqual(['topdown']);
    expect(classifyTaxonomy({ ...legacy, kind: 'model', pov: ['iso'] }).views).toEqual([]);
  });

  it('respects an explicit HD-rendered look even when nearest-neighbour filtering is requested', () => {
    expect(
      classifyTaxonomy({
        id: 'tile',
        pack: 'ssi',
        kind: 'sprite',
        pixelArt: true,
        set: 'smallscaleint',
        keywords: ['hd-rendered'],
        drawnView: 'iso',
      }),
    ).toMatchObject({ look: 'hd', family: 'smallscaleint', views: ['iso'] });
  });

  it('retains a known style family and pack camera choices', () => {
    const card = { id: 'model', kind: 'model', resolved: {} } as unknown as ResolvedCard;
    const collection = { style_family: 'chunky-low-poly', cameras: ['isometric', 'third-person'] } as ResolvedCard;
    expect(cardTaxonomy(card, 'p', undefined, collection)).toMatchObject({
      look: 'low-poly',
      family: 'chunky-low-poly',
      cameras: ['follow', 'iso'],
    });
  });

  it('keeps a multi-role character with hero and enemy roles under characters', () => {
    expect(
      classifyTaxonomy({ id: 'knight', pack: 'p', kind: 'model', subkind: 'character', roles: ['hero', 'enemy'] })
        .content,
    ).toBe('characters');
  });

  it('recognizes an explicitly tagged monster subject independently of combat roles', () => {
    expect(
      classifyTaxonomy({
        id: 'orc',
        pack: 'p',
        kind: 'model',
        subkind: 'character',
        subjects: ['orc', 'character'],
        roles: ['npc'],
      }).content,
    ).toBe('monsters');
  });

  it('reports eligible coverage denominators including 3D cameras', () => {
    const tree = taxonomyTree([
      classifyTaxonomy({ id: 'model', pack: 'p', kind: 'model', pov: ['iso'] }),
      classifyTaxonomy({ id: 'sprite', pack: 'p', kind: 'sprite', pixelArt: true }),
      classifyTaxonomy({ id: 'track', pack: 'a', kind: 'audio', subkind: 'music' }),
    ]);
    expect(tree.coverage.camera).toBe(1);
    expect(tree.eligible).toMatchObject({ look: 2, view: 1, camera: 1, audioKind: 1, license: 3 });
  });

  it('counts a known tool type while leaving an unclassified input unknown', () => {
    const tree = taxonomyTree([
      classifyTaxonomy({ id: 'tool', pack: 'p', kind: 'tool' }),
      classifyTaxonomy({ id: 'unknown', pack: 'p', kind: '' }),
    ]);
    expect(tree.eligible.type).toBe(2);
    expect(tree.coverage.type).toBe(1);
  });

  it('counts known front and three-quarter views while keeping none and missing unknown', () => {
    const sprite = (id: string, drawnView?: string) =>
      classifyTaxonomy({ id, pack: 'p', kind: 'sprite', pixelArt: true, drawnView });
    const front = sprite('front', 'front');
    const threeQuarter = sprite('quarter', 'three-quarter');
    expect(front.views).toEqual([]);
    expect(threeQuarter.views).toEqual([]);
    const tree = taxonomyTree([front, threeQuarter, sprite('none', 'none'), sprite('missing')]);
    expect(tree.coverage.view).toBe(2);
    expect(tree.eligible.view).toBe(4);
  });

  it('corrects the old generated view for SmallScaleInt packs explicitly named top-down', () => {
    const pack = 'smallscaleint-2d-zombie-pack-2-top-down';
    const card = {
      id: 'sprite',
      kind: 'sprite',
      image: { pixel_art: true },
      sprite: { drawn_view: 'iso' },
      provenance: { '*': { tool: 'smallscaleint-layout@0.1' } },
      resolved: { pov_fit: ['iso', 'topdown'] },
    } as unknown as ResolvedCard;
    expect(cardTaxonomy(card, pack).views).toEqual(['topdown']);
    card.provenance = {
      '*': { by: 'code', tool: 'smallscaleint-layout@0.1', at: '2026-12-01T00:00:00Z' },
      'sprite.drawn_view': { by: 'human', locked: true, at: '2026-12-01T00:00:00Z' },
    };
    expect(cardTaxonomy(card, pack).views).toEqual(['iso']);
    card.provenance = { '*': { by: 'human' } };
    expect(cardTaxonomy(card, pack).views).toEqual(['iso']);
  });

  it('uses authored audio metadata without inventing genres or an ambience classification', () => {
    expect(
      classifyTaxonomy({
        id: 'rain',
        pack: 'sounds',
        kind: 'audio',
        subkind: 'ambience',
        genres: ['ambient'],
        moods: ['calm'],
      }),
    ).toMatchObject({ type: 'audio', audioKind: 'ambience', audioStyles: ['ambient', 'calm'] });
    expect(classifyTaxonomy({ id: 'unknown', pack: 'sounds', kind: 'audio' })).toMatchObject({
      type: 'audio',
      audioKind: null,
      audioStyles: [],
    });
    expect(classifyTaxonomy({ id: 'track', pack: 'sounds', kind: 'audio', subkind: 'music/track' }).audioKind).toBe(
      'music',
    );
    expect(classifyTaxonomy({ id: 'impact', pack: 'sounds', kind: 'audio', subkind: 'sfx/impact' }).audioKind).toBe(
      'sfx',
    );
  });

  it('does not equate all creatures with monsters', () => {
    expect(classifyTaxonomy({ id: 'pet', pack: 'a', kind: 'model', subkind: 'creature' }).content).toBeNull();
    expect(
      classifyTaxonomy({ id: 'boss', pack: 'a', kind: 'model', subkind: 'creature', roles: ['boss'] }).content,
    ).toBeNull();
    expect(classifyTaxonomy({ id: 'ogre', pack: 'a', kind: 'model', subkind: 'monster' }).content).toBe('monsters');
  });

  it('classifies a map inspiration as visual environment content', () => {
    expect(
      classifyTaxonomy({ id: 'map', pack: 'a', kind: 'inspiration', subkind: 'map', roles: ['hero'] }),
    ).toMatchObject({
      type: 'visual',
      content: 'environment',
    });
  });

  it('treats 3D viewpoints as camera choices and does not infer absent pixel views', () => {
    expect(
      classifyTaxonomy({ id: 'model', pack: 'kaykit', kind: 'model', styleFamily: 'chunky-low-poly', pov: ['iso'] }),
    ).toMatchObject({ look: 'low-poly', views: [], cameras: ['iso'] });
    expect(classifyTaxonomy({ id: 'sprite', pack: 'p', kind: 'sprite', pixelArt: true, pov: ['iso'] })).toMatchObject({
      look: 'pixel-art',
      views: [],
    });
  });

  it('counts assets once in a branch, honours allowed ids, and makes view a hard filter', () => {
    const entries = [
      classifyTaxonomy({
        id: 'one',
        pack: 'a',
        kind: 'sprite',
        pixelArt: true,
        set: 'ssi',
        drawnView: 'iso',
        license: 'CC0-1.0',
      }),
      classifyTaxonomy({ id: 'two', pack: 'b', kind: 'sprite', pixelArt: true, set: 'ssi', drawnView: 'side' }),
      classifyTaxonomy({ id: 'three', pack: 'b', kind: 'sprite', pixelArt: true, set: 'ssi' }),
    ];
    expect(taxonomyTree(entries, { allowedIds: new Set(['one', 'three']) }).total).toBe(2);
    expect(taxonomyTree(entries, { view: 'iso' }).total).toBe(1);
    expect(taxonomyTree(entries, { view: 'topdown' }).total).toBe(0);
    expect(taxonomyTree(entries, { view: 'side' }).total).toBe(1);
    expect(taxonomyTree(entries).total).toBe(3);
    expect(taxonomyTree(entries).facets).toMatchObject({ license: { 'CC0-1.0': 1 }, view: { iso: 1, side: 1 } });
  });
});
