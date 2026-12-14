import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { preparedLibrary } from './assets-fixture.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));

async function render(options: { refHeight?: number; lock?: object; args?: string[] } = {}) {
  const assets = preparedLibrary();
  if (options.refHeight !== undefined) {
    const cardPath = join(assets, 'packs/kenney-mini-dungeon/collection.card.json');
    const card = JSON.parse(readFileSync(cardPath, 'utf8'));
    card.collection_info.ref_height = options.refHeight;
    writeFileSync(cardPath, JSON.stringify(card));
  }
  const extracted = join(assets, 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format');
  mkdirSync(join(extracted, 'Textures'), { recursive: true });
  const gltf = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }).padEnd(32, ' '));
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + gltf.length, 8);
  header.writeUInt32LE(gltf.length, 12);
  header.write('JSON', 16);
  writeFileSync(join(extracted, 'wall.glb'), Buffer.concat([header, gltf]));
  writeFileSync(join(extracted, 'Textures/colormap.png'), 'texture');
  const parent = tempDir();
  const gamesDir = join(parent, 'games with spaces');
  const game = join(gamesDir, 'g1');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  writeFileSync(join(game, 'gm.lock.json'), JSON.stringify({ pov: 'iso', ...options.lock }));
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'pixel-art', pov: 'iso', assets: [] }),
  );
  const blobs = tempDir('sprite-blobs-');
  const python = join(game, 'renderer');
  const captured = join(game, 'job.json');
  writeFileSync(
    python,
    `#!${process.execPath}
import fs from 'node:fs';
const job = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
fs.copyFileSync(process.argv[3], '${captured}');
fs.writeFileSync(job.output, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0e8AAAAASUVORK5CYII=', 'base64'));
console.log('built');
`,
  );
  chmodSync(python, 0o755);
  const result = await gm(
    [
      'sprite',
      'from-model',
      't1:kenney-mini-dungeon/wall@2.0',
      '--dirs',
      '4',
      '--python',
      python,
      '--game',
      'g1',
      '--games-dir',
      gamesDir,
      ...(options.args ?? []),
    ],
    {
      cwd: parent,
      env: { OGM_ASSETS_ROOT: assets, OGM_BLOB_ROOT: blobs, GM_SKILLS_DIR: join(root, 'skills') },
    },
  );
  return { result, captured, extracted, game };
}

describe('sprite from-model', () => {
  it('resolves the model and passes effective rights and the requested layout to the renderer', async () => {
    const { result, captured, extracted, game } = await render({ refHeight: 0.78 });
    expect(result.code, result.err.join('\n')).toBe(0);
    const job = JSON.parse(readFileSync(captured, 'utf8'));
    expect(job).toMatchObject({
      height_px: 43,
      ref_height: 0.78,
      ref_height_source: 't1:kenney-mini-dungeon@2.0',
      fit: false,
    });
    expect(job.dirs).toBe(4);
    expect(job.model).toBe(join(extracted, 'wall.glb'));
    expect(job.inputs).toHaveLength(2);
    expect(job.provenance.source_pack).toBe('t1:kenney-mini-dungeon@2.0');
    expect(job.provenance.rights.uses).toContain('in-game');
    expect(job.output).toMatch(/assets\/sprites\/wall-[0-9a-f]{8}\/static\.png$/);
    expect(result.out.join(' ')).toContain(`cd '${game}' && gm assets register`);
    expect(readFileSync(job.output).length).toBeGreaterThan(0);
  }, 120000);

  it("renders at the game's hero_px and the pack's ref_height", async () => {
    const { result, captured } = await render({ refHeight: 0.78, lock: { pixel: { hero_px: 62, tile: [128, 64] } } });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(readFileSync(captured, 'utf8'))).toMatchObject({ height_px: 62, ref_height: 0.78 });
  }, 120000);

  it('refuses a pack without ref_height, naming the field', async () => {
    const { result } = await render();
    expect(result.code).toBe(2);
    expect(result.err.join(' ')).toContain('t1:kenney-mini-dungeon@2.0 has no collection_info.ref_height');
  }, 120000);

  it('fits the model to its own height only when asked, and records it', async () => {
    const { result, captured } = await render({ args: ['--fit-model'] });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(readFileSync(captured, 'utf8'))).toMatchObject({
      ref_height: null,
      ref_height_source: 'fit',
      fit: true,
    });
  }, 120000);

  it('rejects an invalid gm.lock.json pixel.hero_px', async () => {
    const { result } = await render({ refHeight: 0.78, lock: { pixel: { hero_px: 0 } } });
    expect(result.code).toBe(2);
    expect(result.err.join(' ')).toContain('pixel.hero_px');
  }, 120000);

  it('rejects invalid direction counts before rendering', async () => {
    const result = await gm(['sprite', 'from-model', 'anything', '--dirs', '3']);
    expect(result.code).toBe(2);
    expect(result.err.join(' ')).toContain('directions must be');
  });
});
