import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import {
  ATLAS_COLLECTION_ID,
  ATLAS_GENERATION,
  ATLAS_PACK,
  atlasDatabasePath,
  buildAtlasDatabase,
} from '../src/atlas.js';
import { catalogTaxonomyTree } from '../src/catalog-taxonomy-tree.js';
import { catalogAudioSourceHash, catalogTaxonomy } from '../src/catalog-taxonomy.js';
import { buildCatalog } from '../src/catalog.js';
import { buildIndex } from '../src/index.js';
import {
  rankTaxonomyThumbnailCandidates,
  taxonomyThumbnailCandidates,
  taxonomyThumbnailChoices,
  taxonomyThumbnailNodePaths,
  type TaxonomyThumbnailCandidate,
} from '../src/taxonomy-thumbnail-selection.js';
import { taxonomyThumbnailNodeKey, thumbnailHash } from '../src/taxonomy-thumbnail-store.js';
import type { TaxonomyNode } from '../src/taxonomy.js';
import { FIXTURE } from './helpers.js';

function candidate(id: string, tags: string[], path = `${id}.png`): TaxonomyThumbnailCandidate {
  return { id, pack: 'test-pack', tags, pixelArt: true, rights: 'fixture', source: { kind: 'file', path } };
}

it('selects four distinct previews by uncovered tags with stable ties', () => {
  const pool = [
    candidate('a', ['dungeon', 'sword', 'steel']),
    candidate('b', ['dungeon', 'sword']),
    candidate('c', ['forest', 'tree']),
    candidate('d', ['undead', 'archer']),
    candidate('e', ['village']),
    candidate('f', ['boots'], 'a.png'),
  ];
  const ids = (entries: TaxonomyThumbnailCandidate[]) => rankTaxonomyThumbnailCandidates(entries).map(({ id }) => id);
  expect(ids(pool)).toEqual(['a', 'c', 'd', 'e']);
  expect(ids([...pool].reverse())).toEqual(ids(pool));
});

it('walks failed choices without covering their tags or trying them again', () => {
  const choices = taxonomyThumbnailChoices(
    [
      candidate('a', ['dungeon', 'sword', 'steel', 'lantern']),
      candidate('b', ['forest', 'tree', 'leaves']),
      candidate('c', ['forest', 'tree']),
      candidate('d', ['dungeon', 'sword']),
    ],
    3,
  );
  expect(choices.next().value).toMatchObject({ id: 'a' });
  expect(choices.next(false).value).toMatchObject({ id: 'b' });
  expect(choices.next(true).value).toMatchObject({ id: 'd' });
  expect(choices.next(true).value).toMatchObject({ id: 'c' });
  expect(choices.next(true).done).toBe(true);
});

function treeKeys(nodes: TaxonomyNode[], path: string[] = []): string[] {
  return nodes.flatMap((node) => {
    const next = [...path, node.id];
    return [taxonomyThumbnailNodeKey(next), ...treeKeys(node.children, next)];
  });
}

it('matches the counted tree and uses sprite frames and local audio artwork', async () => {
  const cards = await buildIndex(FIXTURE);
  const index = buildCatalog(
    cards,
    ['kenney-mini-dungeon', 'kenney-tiny-dungeon', 'kenney-music-loops', 'kenney-rpg-audio'].map((id) => ({ id })),
  );
  const orc = index.assets.find(({ id }) => id === 't1:kenney-mini-dungeon/character-orc@2.0')!;
  const wall = index.assets.find(({ id }) => id === 't1:kenney-mini-dungeon/wall@2.0')!;
  const tile = index.assets.find(({ id }) => id === 't1:kenney-tiny-dungeon/tiles/tile-0097@1.0')!;
  const audio = index.assets.find(({ id }) => id.includes('/loops/infinite-descent@'))!;
  const wallMedia = index.recovered.get(wall.id)!;
  wallMedia.previews = { thumb: wallMedia.sourcePath, sheet: 'packs/kenney-mini-dungeon/2.0/extracted/unsafe.png' };
  wallMedia.rights = { ...wallMedia.rights, redistribution: 'in-build' };
  const tileMedia = index.recovered.get(tile.id)!;
  tileMedia.previews = { thumb: tileMedia.sourcePath };
  tileMedia.rights = { uses: ['in-game'], audience: 'public', redistribution: 'free' };
  index.recovered.get(audio.id)!.previews = {};
  tile.sprite = {
    sheet: { frame_w: 16, frame_h: 16, cols: 2, rows: 2, margin_px: 1, spacing_px: 2 },
    animations: [{ name: 'idle', frames: [3] }],
  };
  const nodes = await taxonomyThumbnailCandidates(index);
  expect(new Set(nodes.keys())).toEqual(new Set(treeKeys((await catalogTaxonomyTree(index)).nodes)));
  const visual = nodes.get(taxonomyThumbnailNodeKey(['visual']))?.candidates;
  expect(visual?.map(({ id }) => id)).not.toContain(wall.id);
  expect(visual?.find(({ id }) => id === orc.id)).toMatchObject({
    source: { path: index.recovered.get(orc.id)?.previews.thumb },
    alternates: [{ path: index.recovered.get(orc.id)?.previews.sheet }],
  });
  const tileKey = taxonomyThumbnailNodeKey(taxonomyThumbnailNodePaths(catalogTaxonomy(tile)).at(-1)!);
  expect(nodes.get(tileKey)?.candidates.find(({ id }) => id === tile.id)?.source).toMatchObject({
    kind: 'file',
    path: tileMedia.sourcePath,
    crop: { left: 19, top: 19, width: 16, height: 16, sheetWidth: 36, sheetHeight: 36 },
  });
  const audioSource = nodes
    .get(taxonomyThumbnailNodeKey(['audio', 'music', 'chiptune']))
    ?.candidates.find(({ id }) => id === audio.id)?.source;
  expect(audioSource).toEqual({
    kind: 'waveform',
    audioPath: index.recovered.get(audio.id)!.sourcePath,
    intake: {
      path: `packs/kenney-music-loops/derived/waveforms/${thumbnailHash(audio.id)}.json`,
      sourceHash: catalogAudioSourceHash(audio),
    },
  });
});

it('gets bounded candidates for both lazy atlas content branches', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taxonomy-thumbnail-atlas-'));
  try {
    const cards = await buildIndex(FIXTURE);
    const base = cards.collections['t1:kenney-mini-dungeon@2.0']!;
    cards.collections[ATLAS_COLLECTION_ID] = {
      ...base,
      id: ATLAS_COLLECTION_ID,
      generation: ATLAS_GENERATION,
      resolved: { ...base.resolved, style_family: 'pixel-art', set: ATLAS_PACK },
    };
    const subjects = [...Array.from({ length: 130 }, () => 'potion'), 'goblin', 'ogre'];
    buildAtlasDatabase(atlasDatabasePath(root), {
      captions: subjects.map((subject) => `${subject} icon`),
      subjects,
      storageFiles: [{ path: 'tokens.npy', sha256: `sha256:${'a'.repeat(64)}`, bytes: 1, format: 'npy' }],
    });
    const index = buildCatalog(cards, [{ id: ATLAS_PACK }, { id: 'kenney-mini-dungeon' }]);
    index.atlas = { root, cards };
    const nodes = await taxonomyThumbnailCandidates(index);
    const key = (content: string) => taxonomyThumbnailNodeKey(['visual', 'pixel-art', ATLAS_PACK, content]);
    expect(nodes.get(key('items'))?.candidates).toHaveLength(64);
    expect(nodes.get(key('monsters'))?.candidates.map(({ source }) => source)).toEqual([
      { kind: 'atlas', row: 130 },
      { kind: 'atlas', row: 131 },
    ]);
    unlinkSync(atlasDatabasePath(root));
    const withoutAtlas = await taxonomyThumbnailCandidates(index);
    expect(withoutAtlas.get(taxonomyThumbnailNodeKey(['visual']))?.candidates).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 't1:kenney-mini-dungeon/character-orc@2.0' })]),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
