import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { AssetCard, MapLayoutSpec } from '@ogm/contracts';

import { gm, tempDir } from './helpers.js';
import { ANNUAL, EXAMPLE_SPEC, SOURCE_CARD, rightsLibrary } from './library-rights.js';

type Candidate = Omit<MapLayoutSpec, 'tags'> & {
  tags: { judged: MapLayoutSpec['tags']['judged']; computed?: Partial<MapLayoutSpec['tags']['computed']> };
};

const fixture = new URL('../../contracts/fixtures/cards/layout-profantasy-example-dungeon.json', import.meta.url);

function testMap() {
  const root = rightsLibrary();
  const sourceCard = join(root, ANNUAL, 'cards/example-dungeon-01.card.json');
  const card = JSON.parse(readFileSync(sourceCard, 'utf8')) as AssetCard;
  const sourcePath = 'maps/example-dungeon-01.png';
  const source = readFileSync(join(root, ANNUAL, sourcePath));
  const hash = `sha256:${createHash('sha256').update(source).digest('hex')}`;
  Object.assign(card.source!.files[0]!, { path: sourcePath, sha256: hash, bytes: source.length });
  card.source!.content_hash = hash;
  card.map!.layout_spec = { status: 'pending' };
  writeFileSync(sourceCard, JSON.stringify(card));

  const candidate = JSON.parse(readFileSync(fixture, 'utf8')) as Candidate;
  candidate.source.content_hash = hash;
  candidate.connections = candidate.connections.filter((connection) => connection.type !== 'stairs-down');
  delete candidate.tags.computed;
  const cwd = tempDir('gm-maps-import-');
  const candidatePath = join(cwd, 'candidate.json');
  const cli = (args: string[]) => gm(['maps', ...args], { cwd, env: { OGM_ASSETS_ROOT: root } });
  const importLayout = (doc: Candidate) => {
    writeFileSync(candidatePath, JSON.stringify(doc));
    return cli(['import', 'candidate.json', '--json']);
  };
  const layouts = join(root, ANNUAL, 'layouts');
  return { root, sourceCard, card, candidate, candidatePath, cli, importLayout, layouts };
}

describe('gm maps import', () => {
  it('links a validated graph and derives the metrics used by index, search and info', async () => {
    const { candidate, candidatePath, cli, importLayout, layouts, sourceCard, card } = testMap();
    candidate.tags.computed = { room_count: 100, loop_count: 12, secret_count: 0, size_class: 'huge' };
    candidate.rooms[0]!.area_cells = 300;
    candidate.rooms[0]!.size_class = 'huge';
    delete candidate.rooms[1]!.area_cells;
    delete candidate.rooms[1]!.size_class;

    const imported = await importLayout(candidate);
    expect(imported.code, imported.err.join('\n')).toBe(0);
    expect(JSON.parse(readFileSync(candidatePath, 'utf8'))).toEqual(candidate);
    expect(
      readdirSync(layouts, { recursive: true }).filter((file) => String(file).endsWith('.layout.json')),
    ).toHaveLength(1);
    expect(JSON.parse(readFileSync(sourceCard, 'utf8'))).toMatchObject({
      source: card.source,
      map: { layout_spec: { id: EXAMPLE_SPEC, status: 'extracted', confidence: candidate.extraction.confidence } },
    });

    const index = await cli(['index', '--json']);
    expect(index.code, index.err.join('\n')).toBe(0);
    expect(JSON.parse(index.out[0]!)).toMatchObject({ with_layout: 1, invalid: 0 });
    const search = await cli(['search', '--rooms', '7', '--loops', '1', '--secret', '--json']);
    expect(search.code, search.err.join('\n')).toBe(0);
    expect(search.out.map((line) => JSON.parse(line))).toEqual([expect.objectContaining({ id: SOURCE_CARD })]);
    const info = await cli(['info', SOURCE_CARD, '--json']);
    expect(info.code, info.err.join('\n')).toBe(0);
    const graph = JSON.parse(info.out[0]!) as MapLayoutSpec;
    expect(graph).toMatchObject({
      id: EXAMPLE_SPEC,
      source: candidate.source,
      tags: {
        computed: {
          room_count: 7,
          connection_count: 8,
          loop_count: 1,
          secret_count: 1,
          total_area_cells: 504,
          size_class: 'medium',
        },
      },
    });
    expect(graph.rooms[0]).toMatchObject({ id: 'entry', area_cells: 24, size_class: 'small' });
    expect(graph.rooms[1]).toMatchObject({ id: 'hall', area_cells: 256, size_class: 'large' });
  });

  it('accepts a retry and preserves the card and graph when a different layout is proposed', async () => {
    const { candidate, importLayout, layouts, sourceCard } = testMap();
    const pendingCard = readFileSync(sourceCard, 'utf8');
    const first = await importLayout(candidate);
    expect(first.code, first.err.join('\n')).toBe(0);
    const files = readdirSync(layouts, { recursive: true, encoding: 'utf8' });
    const graphPath = join(
      layouts,
      files.find((file) => file.endsWith('.layout.json'))!,
    );
    const savedGraph = readFileSync(graphPath, 'utf8');
    const savedCard = readFileSync(sourceCard, 'utf8');

    // Simulate an interruption after the graph write and before the card rename.
    writeFileSync(sourceCard, pendingCard);
    const retry = await importLayout(candidate);
    expect(retry.code, retry.err.join('\n')).toBe(0);
    const conflict = await importLayout({ ...candidate, id: EXAMPLE_SPEC.replace(/#1$/, '#2') });
    expect(conflict.code).toBe(1);
    expect(conflict.err.join('\n')).toContain(EXAMPLE_SPEC);
    expect(readFileSync(sourceCard, 'utf8')).toBe(savedCard);
    expect(readFileSync(graphPath, 'utf8')).toBe(savedGraph);
    expect(readdirSync(layouts, { recursive: true, encoding: 'utf8' })).toEqual(files);
  });

  it('reuses a graph at an existing library filename and rejects a conflicting graph with its identity', async () => {
    const { candidate, importLayout, layouts, sourceCard } = testMap();
    const pendingCard = readFileSync(sourceCard, 'utf8');
    expect((await importLayout(candidate)).code).toBe(0);
    const [published] = readdirSync(layouts);
    const namedGraph = join(layouts, 'reviewed/dungeon.layout.json');
    mkdirSync(dirname(namedGraph));
    renameSync(join(layouts, published!), namedGraph);
    const legacyGraph = JSON.parse(readFileSync(namedGraph, 'utf8')) as MapLayoutSpec;
    delete legacyGraph.source.required_use;
    delete legacyGraph.rooms[0]!.area_cells;
    delete legacyGraph.rooms[0]!.size_class;
    legacyGraph.tags.computed.level_change_count = 0;
    legacyGraph.tags.computed.longest_path_rooms = 4;
    const savedGraph = JSON.stringify(legacyGraph);
    writeFileSync(namedGraph, savedGraph);
    const savedCard = readFileSync(sourceCard, 'utf8');
    const retry = await importLayout(candidate);
    expect(retry.code, retry.err.join('\n')).toBe(0);

    writeFileSync(sourceCard, pendingCard);
    const conflict = await importLayout({ ...candidate, notes: 'A different reviewed layout' });
    expect(conflict.code).toBe(1);
    expect(conflict.err.join('\n')).toContain('already exists');
    expect(readFileSync(sourceCard, 'utf8')).toBe(pendingCard);
    expect(readdirSync(layouts)).toEqual(['reviewed']);
    expect(readFileSync(namedGraph, 'utf8')).toBe(savedGraph);

    expect((await importLayout(candidate)).code).toBe(0);
    expect(readFileSync(sourceCard, 'utf8')).toBe(savedCard);
    expect(readdirSync(layouts)).toEqual(['reviewed']);
  });

  it('refuses to link a symlinked graph after an interrupted import', async () => {
    const { candidate, importLayout, layouts, sourceCard } = testMap();
    const pendingCard = readFileSync(sourceCard, 'utf8');
    expect((await importLayout(candidate)).code).toBe(0);
    const path = join(
      layouts,
      readdirSync(layouts).find((file) => file.endsWith('.layout.json'))!,
    );
    const target = join(layouts, 'unindexed.json');
    writeFileSync(target, readFileSync(path));
    unlinkSync(path);
    symlinkSync(target, path);
    writeFileSync(sourceCard, pendingCard);

    const result = await importLayout(candidate);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('regular JSON file');
    expect(readFileSync(sourceCard, 'utf8')).toBe(pendingCard);
  });

  it('requires the primary bytes to match even when the card and candidate hashes agree', async () => {
    const { root, sourceCard, candidate, card, importLayout, layouts } = testMap();
    writeFileSync(join(root, ANNUAL, card.source!.files[0]!.path), 'replacement map bytes');
    const prior = readFileSync(sourceCard, 'utf8');

    const result = await importLayout(candidate);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('primary map file');
    expect(readFileSync(sourceCard, 'utf8')).toBe(prior);
    expect(existsSync(layouts)).toBe(false);
  });

  it('reads the primary file from the exact versioned extraction folder', async () => {
    const { root, candidate, card, importLayout, sourceCard } = testMap();
    const primary = card.source!.files[0]!.path;
    const original = join(root, ANNUAL, primary);
    const extracted = join(root, ANNUAL, 'illustrative', 'extracted', primary);
    mkdirSync(dirname(extracted), { recursive: true });
    renameSync(original, extracted);
    writeFileSync(original, 'different map bytes at the old path');
    delete card.source!.files[0]!.role;
    writeFileSync(sourceCard, JSON.stringify(card));

    const result = await importLayout(candidate);
    expect(result.code, result.err.join('\n')).toBe(0);
  });

  it('keeps an explicitly locked layout association', async () => {
    const { card, candidate, importLayout, layouts, sourceCard } = testMap();
    card.provenance['map.layout_spec'] = { by: 'human', locked: true, at: candidate.extraction.at };
    const prior = JSON.stringify(card);
    writeFileSync(sourceCard, prior);

    const result = await importLayout(candidate);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('layout association is locked');
    expect(readFileSync(sourceCard, 'utf8')).toBe(prior);
    expect(existsSync(layouts)).toBe(false);
  });

  it('requires an effective derive-layout grant even when the inherited rights permit vision input', async () => {
    const { root, sourceCard, candidate, importLayout, layouts } = testMap();
    const collectionPath = join(root, ANNUAL, 'collection.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as AssetCard;
    collection.rights!.uses = ['vision-input'];
    collection.rights!.basis.find((entry) => entry.type === 'decision')!.uses = ['vision-input'];
    writeFileSync(collectionPath, JSON.stringify(collection));
    const prior = readFileSync(sourceCard, 'utf8');

    const result = await importLayout(candidate);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('derive-layout');
    expect(readFileSync(sourceCard, 'utf8')).toBe(prior);
    expect(existsSync(layouts)).toBe(false);
  });

  it('rejects stored collection rights that disagree with their grant basis', async () => {
    const { root, sourceCard, candidate, importLayout, layouts } = testMap();
    const collectionPath = join(root, ANNUAL, 'collection.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as AssetCard;
    collection.rights!.uses = ['vision-input'];
    writeFileSync(collectionPath, JSON.stringify(collection));
    const prior = readFileSync(sourceCard, 'utf8');

    const result = await importLayout(candidate);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('rights=basis');
    expect(readFileSync(sourceCard, 'utf8')).toBe(prior);
    expect(existsSync(layouts)).toBe(false);
  });

  it.each([
    [
      'a stale source hash',
      /hash/i,
      (candidate: Candidate) => (candidate.source.content_hash = `sha256:${'0'.repeat(64)}`),
    ],
    ['an unknown room', /room/i, (candidate: Candidate) => (candidate.connections[0]!.to = 'missing')],
    ['missing extraction checks', /missing.*check/i, (candidate: Candidate) => delete candidate.extraction.checks],
    ['no rooms', /room/i, (candidate: Candidate) => (candidate.rooms = [])],
    [
      'an image-only candidate',
      /image-only|extracted/i,
      (candidate: Candidate) => {
        candidate.extraction.status = 'image-only';
        candidate.rooms = [];
        candidate.connections = [];
        candidate.features = [];
      },
    ],
  ] as const)('rejects %s without writing a graph or changing the card', async (_label, error, edit) => {
    const { sourceCard, candidate, importLayout, layouts } = testMap();
    const prior = readFileSync(sourceCard, 'utf8');
    edit(candidate);

    const result = await importLayout(candidate);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toMatch(error);
    expect(readFileSync(sourceCard, 'utf8')).toBe(prior);
    expect(existsSync(layouts)).toBe(false);
  });
});
