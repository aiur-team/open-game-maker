import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Document, NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import { preparedLibrary, WALL } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const WALL_PIN = 'ed9fc37375fc85fa21dba37c688a140114ec3cb93ed4071c2abd145d375652e1';
const GUIDE = 't1:kenney-mini-dungeon/character-orc@2.0';

async function wallModel(): Promise<Uint8Array> {
  const document = new Document();
  const buffer = document.createBuffer();
  const position = document
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(buffer);
  const primitive = document
    .createPrimitive()
    .setAttribute('POSITION', position)
    .setMaterial(document.createMaterial('stone'));
  document
    .createScene()
    .addChild(document.createNode('wall').setMesh(document.createMesh('wall').addPrimitive(primitive)));
  return new NodeIO().writeBinary(document);
}

describe('gm assets variant registers through the shared provenance receipt (#3217)', () => {
  it('records the pinned source, a reference-only guide and the recolour, keeping the source rights', async () => {
    const root = preparedLibrary();
    writeFileSync(join(root, 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/wall.glb'), await wallModel());
    const cwd = tempDir();
    const where = { cwd, env: { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: tempDir('gm-blobs-') } };
    expect((await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], where)).code).toBe(0);

    const result = await gm(
      [
        'assets',
        'variant',
        WALL,
        '--name',
        'red-wall',
        '--recolour',
        '*=#ff0000',
        '--reference',
        GUIDE,
        '--game',
        'g1',
      ],
      where,
    );
    expect(result.err).toEqual([]);
    expect(result.code).toBe(0);

    const lock = JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')) as AssetsLock;
    const source = lock.assets.find((entry) => entry.id === WALL)!;
    const variant = lock.assets.find((entry) => entry.id === 't3:g1/model/variants/red-wall')!;
    expect(variant).toMatchObject({
      license: source.license,
      rights: source.rights,
      derived_from: [WALL],
      provenance: { status: 'asserted', license_source: 'inherited' },
    });
    expect(variant.provenance!.receipt).toMatchObject({
      kind: 'derivative',
      producer: { type: 'tool', name: 'gm assets variant' },
      ai_generated: false,
      output: { kind: 'model', path: 'assets/model/variants/red-wall.glb', sha256: variant.sha256 },
      inputs: [
        { role: 'contributing', id: WALL, pin: WALL_PIN },
        { role: 'reference', id: GUIDE, pin: expect.stringMatching(/^[0-9a-f]{64}$/) },
      ],
      actions: [{ action: 'recolour', from: WALL_PIN }],
    });
  });

  it('refuses a variant whose source no longer verifies instead of registering an unresolved draft', async () => {
    const root = preparedLibrary();
    writeFileSync(join(root, 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/wall.glb'), await wallModel());
    const cwd = tempDir();
    const where = { cwd, env: { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: tempDir('gm-blobs-') } };
    expect((await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], where)).code).toBe(0);
    const cardFile = join(root, 'packs/kenney-mini-dungeon/cards/wall.card.json');
    writeFileSync(cardFile, JSON.stringify({ ...JSON.parse(readFileSync(cardFile, 'utf8')), status: 'quarantined' }));
    const before = readFileSync(join(cwd, 'assets.lock.json'), 'utf8');

    const result = await gm(
      ['assets', 'variant', WALL, '--name', 'red-wall', '--recolour', '*=#ff0000', '--game', 'g1'],
      where,
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('provenance is unresolved');
    expect(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')).toBe(before);
    expect(existsSync(join(cwd, 'assets/model/variants/red-wall.glb'))).toBe(false);
  });
});
