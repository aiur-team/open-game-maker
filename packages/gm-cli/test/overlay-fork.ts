import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Document } from '@gltf-transform/core';
import sharp from 'sharp';

import { profileManifest } from '../../gm-verify/test/profile-fixture.js';
import { tempDir } from './helpers.js';

const MANIFEST = {
  ...profileManifest('webgl2'),
  id: 'lantern',
  images: { logo: { mode: 'layered', plate: 'media/plate.png', layers: [] } },
};

export type Fork = { root: string; ogm: string };

export const MODELS = 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format';

/** A one-material model `gm assets variant` can recolour. */
export function triangle(): Document {
  const document = new Document();
  const position = document
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(document.createBuffer());
  const primitive = document
    .createPrimitive()
    .setAttribute('POSITION', position)
    .setMaterial(document.createMaterial('steel'));
  const node = document.createNode('wall').setMesh(document.createMesh('wall').addPrimitive(primitive));
  document.createScene().addChild(node);
  return document;
}

/** An upstream project at the root, with its own package, and one built game in `ogm/`. */
export async function fork(): Promise<Fork> {
  const root = tempDir('overlay-commands-');
  const ogm = join(root, 'ogm');
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  put('package.json', '{"name":"upstream","scripts":{"build":"exit 9"}}');
  put('game/main.txt', 'upstream');
  put('ogm/package.json', '{"name":"lantern","scripts":{"build":"node build.cjs"}}');
  put('ogm/gm.manifest.json', JSON.stringify(MANIFEST));
  put('ogm/dist/index.html', '<!doctype html>');
  put('ogm/dist/design/design.json', '{}');
  put('ogm/review/decisions.json', '{"screens":{"play":{"target":"review/target.png"}}}');
  put('ogm/review/target.png', 'target');
  put('ogm/review/still.png', 'still');
  put('ogm/qa/starts.json', '{"duel":{"mode":"host"}}');
  put('body.md', 'Sheet: `review/still.png`\n');
  mkdirSync(join(ogm, 'public/media'), { recursive: true });
  await sharp({ create: { width: 40, height: 20, channels: 4, background: '#0000ff' } })
    .png()
    .toFile(join(ogm, 'public/media/plate.png'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'game');
  return { root, ogm };
}
