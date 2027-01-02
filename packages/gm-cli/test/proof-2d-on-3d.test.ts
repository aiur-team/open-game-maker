import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, it } from 'vitest';

const at = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
type Output = { fileName: string; code?: string; source?: string | Uint8Array }[];
type Vite = { build(config: object): Promise<{ output: Output }> };

/* The comparison in prototypes/2d-on-3d is only worth something while both games are the same level (#5218). */
it('the 2D level on the 3D foundation still builds, and its level is that of the 2D starter', async () => {
  const vite = pathToFileURL(createRequire(at('templates/game-2d/package.json')).resolve('vite')).href;
  const { build } = (await import(vite)) as Vite;
  const { output } = await build({
    configFile: at('prototypes/2d-on-3d/vite.config.mjs'),
    mode: 'published',
    logLevel: 'silent',
    build: { write: false },
  });
  const file = (name: string) => String(output.find(({ fileName }) => fileName === name)?.source);
  const level = JSON.parse(readFileSync(at('templates/game-2d/design/level.json'), 'utf8')) as object;
  expect(JSON.parse(file('design/design.json'))).toMatchObject(level);

  const code = output.map((part) => part.code ?? '').join('\n');
  expect(code).toContain('WebGLRenderer');
  expect(code).not.toContain('phaser.io');
}, 120_000);
