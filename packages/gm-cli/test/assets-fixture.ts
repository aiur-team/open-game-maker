import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import type { AssetMetadata, AssetsLock } from '@ogm/contracts';

import { fixtureAssetInventory } from '../../../scripts/test/fixture-asset-inventory.js';
import { gm, library, tempDir } from './helpers.js';

export const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
export const WALL = 't1:kenney-mini-dungeon/wall@2.0';
export const SYNTY = 't1:synty-polygon-goblin-war-camp/buildings/sm-bld-prop-torch-01@v3';
export const MAP = 't1:profantasy-cartographers-annual/example-dungeon-01@illustrative';
export const SHEET = 't1:kenney-mini-dungeon/character-sheet@2.0';

export const SHEET_META = {
  sprite: {
    drawn_view: 'iso',
    animations: [
      {
        name: 'walk',
        frames: [0, 1],
        directions: ['E', 'N'],
        sheets: [
          {
            path: 'Spritesheets/character-sheet.png',
            variant: 'shadowless',
            frame_w: 8,
            frame_h: 8,
            cols: 2,
            rows: 1,
          },
        ],
      },
    ],
  },
} satisfies AssetMetadata;

export function preparedLibrary(): string {
  const root = library();
  const files = [
    ['packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/character-orc.glb', 'orc-bytes'],
    ['packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/wall.glb', 'wall-bytes'],
    ['packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/Textures/colormap.png', 'map-bytes'],
    ['packs/synty-polygon-goblin-war-camp/v3/extracted/FBX/Buildings/SM_Bld_Prop_Torch_01.fbx', 'torch-bytes'],
    ['packs/kenney-mini-dungeon/2.0/extracted/Spritesheets/character-sheet.png', 'sheet-bytes'],
  ] as const;
  for (const [relative, content] of files) {
    const file = join(root, relative);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content);
  }
  writeFileSync(
    join(root, 'packs/kenney-mini-dungeon/cards/character-sheet.card.json'),
    `${JSON.stringify(
      {
        schema: 'ogm.asset-card/1.1',
        vocab: '2026-10-26',
        id: SHEET,
        card_type: 'asset',
        status: 'measured',
        title: 'Character sheet',
        kind: 'sprite',
        subkind: 'character',
        collection: 't1:kenney-mini-dungeon@2.0',
        source: {
          files: [
            {
              path: 'Spritesheets/character-sheet.png',
              sha256: `sha256:${'a'.repeat(64)}`,
              bytes: 11,
              format: 'png',
              role: 'primary',
            },
          ],
          content_hash: `sha256:${'a'.repeat(64)}`,
        },
        image: { width_px: 16, height_px: 8, has_alpha: true, pixel_art: true },
        ...SHEET_META,
        provenance: {
          '*': { by: 'code', tool: 'gm-measure@0.1', at: '2026-11-01T12:00:00Z' },
        },
      },
      null,
      2,
    )}\n`,
  );
  fixtureAssetInventory(root);
  return root;
}

/** An available, empty inventory for tests whose blob fixtures are game-owned. */
export function emptyLibrary(): string {
  const root = tempDir('gm-empty-library-');
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  return root;
}

/** Create and commit the inventory a game uses for offline policy checks. */
export async function commitInventory(cwd: string, root: string): Promise<void> {
  const result = await gm(['assets', 'inventory'], { cwd, env: { OGM_ASSETS_ROOT: root } });
  if (result.code !== 0) throw new Error(result.err.join('\n'));
  const git = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' });
  if (!existsSync(join(cwd, '.git'))) git('init', '-q');
  git('add', 'assets.inventory.json');
  const message = join(tempDir('gm-inventory-message-'), 'message');
  writeFileSync(message, 'Refresh inventory\n');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.test',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '--no-verify',
    '-q',
    '-F',
    message,
  );
}

/** Seed a previously vendored fixture without using the now-refused library vendor commands. */
export function seedLegacyVendored(cwd: string, root: string, id: string, destination: string): void {
  const lockPath = join(cwd, 'assets.lock.json');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as AssetsLock;
  const entry = lock.assets.find((asset) => asset.id === id);
  if (!entry) throw new Error(`fixture has no entry ${id}`);
  const files = [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])].map((file) => {
    const path = join(destination, basename(file.path));
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    copyFileSync(join(root, 'packs/kenney-mini-dungeon/2.0/extracted', file.path), join(cwd, path));
    return { path, sha256: file.sha256 };
  });
  entry.path = files[0]!.path;
  entry.source = 'vendored';
  if (entry.files) entry.files = files.slice(1);
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
}

export function seedGameBlob(cwd: string, root: string, blobs: string, id: string): string {
  const path = join(cwd, 'assets.lock.json');
  const lock = JSON.parse(readFileSync(path, 'utf8')) as AssetsLock;
  const entry = lock.assets.find((asset) => asset.id === id);
  if (!entry) throw new Error(`fixture has no entry ${id}`);
  mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
  for (const file of [{ path: entry.path, sha256: entry.sha256 }, ...(entry.files ?? [])]) {
    copyFileSync(
      join(root, 'packs/kenney-mini-dungeon/2.0/extracted', file.path),
      join(blobs, 'blobs/sha256', file.sha256),
    );
  }
  entry.id = 't3:fixture/model/asset';
  entry.source = 'blob';
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
  return entry.id;
}

export async function useOrc(cwd: string, root: string) {
  return gm(['assets', 'use', ORC, '--family', 'chunky-low-poly', '--pov', 'iso'], {
    cwd,
    env: { OGM_ASSETS_ROOT: root },
  });
}
