import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, expect, it } from 'vitest';

import {
  buildIndex,
  loadCatalog,
  openPublishedCatalog,
  writeCatalogSnapshot,
  type CatalogIndex,
} from '../src/index.js';
import { FIXTURE } from './helpers.js';

const SCRIPT = fileURLToPath(new URL('../../../scripts/assets/catalogue_previews.py', import.meta.url));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=',
  'base64',
);
const drawnFor = (local: string) => `file-${createHash('sha256').update(local).digest('hex').slice(0, 24)}.png`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A library whose one pack has two models and no card. */
function library(uses = ['in-game']) {
  const root = mkdtempSync(join(tmpdir(), 'catalog-uncarded-thumbs-'));
  roots.push(root);
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write('packs/demo/v1/extracted/Props/Rock.fbx', 'model');
  write('packs/demo/v1/extracted/Props/Tree.fbx', 'model');
  write(
    'packs/demo/pack.json',
    JSON.stringify({ versions: { v1: { usage_rights: { uses, audience: 'public', redistribution: 'in-build' } } } }),
  );
  write('catalog.json', JSON.stringify({ packs: [{ id: 'demo', title: 'Demo', version: 'v1', card: null }] }));
  return { root, write };
}

const titled = (catalogue: CatalogIndex, title: string) => catalogue.assets.find((asset) => asset.title === title)!;

it('shows the picture drawn for a file without a card, also from the published index', async () => {
  const { root, write } = library();
  const drawing = `packs/demo/thumbnails/${drawnFor('Props/Rock.fbx')}`;
  write(drawing, PNG);
  const started = Date.now();
  const index = await buildIndex(root);
  const catalogue = await loadCatalog(root, index);
  const rock = titled(catalogue, 'Rock');
  const previews = JSON.parse(JSON.stringify(rock.previews));
  expect(Object.keys(previews)).toEqual(['thumb', 'source']);
  expect(catalogue.recovered.get(rock.id)!.previews).toEqual({ thumb: drawing });
  // A model nobody has drawn yet offers no broken picture.
  const tree = titled(catalogue, 'Tree');
  expect(Object.keys(JSON.parse(JSON.stringify(tree.previews)))).toEqual(['source']);
  expect(catalogue.recovered.get(tree.id)!.previews).toEqual({});

  await writeCatalogSnapshot(root, catalogue, index, started);
  const { snapshot } = openPublishedCatalog(root)!;
  expect(snapshot.asset(rock.id)!.previews).toEqual(previews);
  expect(snapshot.media(rock.id)!.previews).toEqual({ thumb: drawing });
});

it('keeps the drawn picture back when the pack may not be used in a game', async () => {
  const { root, write } = library(['inspiration']);
  write(`packs/demo/thumbnails/${drawnFor('Props/Rock.fbx')}`, PNG);
  const catalogue = await loadCatalog(root);
  const rock = titled(catalogue, 'Rock');
  expect(rock.previews).toEqual({});
  expect(catalogue.recovered.get(rock.id)!.previews).toEqual({});
});

it('publishes finished drawings where the catalogue looks for them, with and without a card', async () => {
  const { root, write } = library();
  cpSync(join(FIXTURE, 'packs/kenney-fonts'), join(root, 'packs/kenney-fonts'), { recursive: true });
  const packs = [
    { id: 'demo', title: 'Demo', version: 'v1', card: null },
    { id: 'kenney-fonts', title: 'Fonts' },
  ];
  write('catalog.json', JSON.stringify({ packs }));
  const cardPath = 'packs/kenney-fonts/cards/kenney-future.card.json';
  const card = JSON.parse(readFileSync(join(root, cardPath), 'utf8'));
  const before = await loadCatalog(root, await buildIndex(root));
  const rock = titled(before, 'Rock');
  // The drawings exist already, so this runs without a browser or an image library.
  write('packs/demo/thumbnails/props/rock.png', PNG);
  write('packs/kenney-fonts/thumbnails/kenney-future.png', PNG);
  const missing = [
    { id: rock.id, kind: 'model', pack: 'demo' },
    { id: card.id, kind: 'font', pack: 'kenney-fonts' },
  ].map((asset) => `${JSON.stringify({ ...asset, source: before.recovered.get(asset.id)!.sourcePath })}\n`);
  write('missing.jsonl', missing.join(''));
  execFileSync('python3', ['-I', SCRIPT, join(root, 'missing.jsonl'), '--root', root], { stdio: 'pipe' });

  const after = await loadCatalog(root, await buildIndex(root));
  expect(after.recovered.get(rock.id)!.previews).toEqual({
    thumb: `packs/demo/thumbnails/${drawnFor('Props/Rock.fbx')}`,
  });
  expect(after.recovered.get(card.id)!.previews).toEqual({
    ...card.previews,
    specimen: 'packs/kenney-fonts/thumbnails/kenney-future.png',
  });
}, 30_000);
