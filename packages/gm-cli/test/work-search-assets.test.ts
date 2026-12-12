import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CATALOG_SNAPSHOT_PATH } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/work/search.js';
import { library } from './helpers.js';
import { quietWorkRepo } from './work-stubs.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

it('answers the asset part of a work search from the catalogue snapshot', async () => {
  const assetsRoot = library();
  const packs = readdirSync(join(assetsRoot, 'packs')).map((id) => ({ id, title: id }));
  writeFileSync(join(assetsRoot, 'catalog.json'), JSON.stringify({ packs }));
  const { root, path } = quietWorkRepo();
  const output: string[] = [];
  const context = {
    cwd: root,
    env: { PATH: path },
    assetsRoot,
    json: true,
    limit: 10,
    out: (line: string) => output.push(line),
  } as GmContext;
  expect(await command.run(context, ['orc'], {})).toBe(0);
  const report = JSON.parse(output[0]!) as { assets: { id: string; card_type?: string }[]; limitations: string[] };
  expect(report.assets[0]).toMatchObject({ id: ORC, card_type: 'asset' });
  expect(report.limitations).not.toContain('Asset catalog unavailable.');
  expect(existsSync(join(assetsRoot, CATALOG_SNAPSHOT_PATH))).toBe(true);
}, 60_000);

it('searches a standalone root inventory exactly once', async () => {
  const { root, path } = quietWorkRepo();
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'package.json'), '{}');
  mkdirSync(join(root, 'docs', 'notes'), { recursive: true });
  mkdirSync(join(root, 'games', 'example'), { recursive: true });
  writeFileSync(join(root, 'games', 'example', 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ id: 'orc-style', question: 'Which orc?' }]));
  const output: string[] = [];
  const context = {
    cwd: root,
    env: { PATH: path },
    assetsRoot: null,
    json: true,
    limit: 10,
    out: (line: string) => output.push(line),
  } as GmContext;
  expect(await command.run(context, ['orc'], {})).toBe(0);
  expect((JSON.parse(output[0]!) as { decisions: unknown[] }).decisions).toHaveLength(1);
});

it('searches a standalone repository before it or its embedded example has an inventory', async () => {
  const { root, path } = quietWorkRepo();
  const example = join(root, 'games', 'example');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'package.json'), '{}');
  mkdirSync(example, { recursive: true });
  writeFileSync(join(example, 'gm.manifest.json'), '{}');
  const output: string[] = [];
  const context = {
    cwd: root,
    env: { PATH: path },
    assetsRoot: null,
    json: true,
    limit: 10,
    out: (line: string) => output.push(line),
  } as GmContext;
  expect(await command.run(context, ['orc'], {})).toBe(0);
  expect((JSON.parse(output[0]!) as { decisions: unknown[] }).decisions).toEqual([]);
});

it('searches both root and nested game inventories when both exist', async () => {
  const { root, path } = quietWorkRepo();
  const game = join(root, 'games', 'example');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(game, 'docs'), { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ id: 'root-orc', question: 'Which orc?' }]));
  writeFileSync(join(game, 'docs', 'decisions.json'), JSON.stringify([{ id: 'game-orc', question: 'Which orc?' }]));
  const output: string[] = [];
  const context = {
    cwd: root,
    env: { PATH: path },
    assetsRoot: null,
    json: true,
    limit: 10,
    out: (line: string) => output.push(line),
  } as GmContext;
  expect(await command.run(context, ['orc'], {})).toBe(0);
  const report = JSON.parse(output[0]!) as { decisions: { decision: { id: string } }[] };
  expect(report.decisions.map(({ decision }) => decision.id).sort()).toEqual(['game-orc', 'root-orc']);
});

it.each(['local', 'shared'])('refuses a search with an ambiguous %s folder inventory', async (location) => {
  const { root, path } = quietWorkRepo();
  const game = join(root, 'games', 'example');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  writeFileSync(join(root, 'package.json'), '{}');
  mkdirSync(join(root, 'docs'), { recursive: true });
  mkdirSync(join(game, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs', 'decisions.json'), JSON.stringify([{ id: 'root-orc', question: 'Which orc?' }]));
  const inventory = location === 'local' ? join(game, 'docs') : join(root, 'docs', 'example');
  mkdirSync(inventory, { recursive: true });
  writeFileSync(join(inventory, 'decisions.json'), JSON.stringify([{ id: 'game-orc', question: 'Which orc?' }]));
  const context = {
    cwd: root,
    env: { PATH: path },
    assetsRoot: null,
    json: true,
    limit: 10,
    out: () => {},
  } as GmContext;
  await expect(command.run(context, ['orc'], {})).rejects.toThrow('ambiguous game location');
});
