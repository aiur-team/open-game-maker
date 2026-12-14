import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { invalidateDerivatives } from '../src/sprite/invalidate.js';
import { inspectModel } from '../src/sprite/model.js';
import { tempDir } from './helpers.js';

describe('sprite model safety', () => {
  it('detects a rig from glTF and rejects undeclared or remote model dependencies', async () => {
    const root = tempDir();
    const model = join(root, 'model.gltf');
    const texture = join(root, 'texture.png');
    writeFileSync(texture, 'texture');
    const doc = {
      asset: { version: '2.0' },
      nodes: [{ mesh: 0, skin: 0 }],
      skins: [{}],
      images: [{ uri: 'texture.png' }],
    };
    writeFileSync(model, JSON.stringify(doc));
    expect(await inspectModel(model, root, [model, texture])).toEqual({ rigged: true });
    await expect(inspectModel(model, root, [model])).rejects.toThrow('undeclared');
    doc.images[0]!.uri = 'data:x/../../../restricted/texture.png';
    writeFileSync(model, JSON.stringify(doc));
    await expect(inspectModel(model, root, [model, texture])).rejects.toThrow('non-embedded');
    doc.images[0]!.uri = 'https://example.invalid/texture.png';
    writeFileSync(model, JSON.stringify(doc));
    await expect(inspectModel(model, root, [model, texture])).rejects.toThrow('remote');
  });

  it('removes all stale animation images when a source right changes or is revoked', async () => {
    const root = tempDir();
    const dir = join(root, 'sprite');
    mkdirSync(dir);
    for (const name of ['idle', 'walk']) {
      writeFileSync(join(dir, `${name}.png`), 'image');
      writeFileSync(join(dir, `${name}.json`), '{}');
      writeFileSync(
        join(dir, `${name}.png.provenance.json`),
        JSON.stringify({ source_rights: { pack: { uses: ['style-reference'] } } }),
      );
    }
    await invalidateDerivatives(root, 'pack', { uses: ['in-game'] });
    expect(existsSync(join(dir, 'idle.png'))).toBe(false);
    expect(existsSync(join(dir, 'walk.png'))).toBe(false);
  });
});
