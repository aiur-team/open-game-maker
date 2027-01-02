import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AssetsLockSchema,
  creditsDocumentSchema,
  creditsFromLock,
  DesignDocSchema,
  editorProblems,
  gameManifestSchema,
} from '@ogm/contracts';
import { ownSdkVersion, resolvedSdk } from '@gm/sdk/vite';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createGame, DEFAULT_DESIGN } from '../src/game.js';
import { controls, manifest } from '../src/manifest.js';

/* The publisher copies a build dir into the games host and the API parses these two files with these schemas. */
const root = fileURLToPath(new URL('..', import.meta.url));
let outDir: string;

beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'gm-game-3d-build-'));
  await build({ root, mode: 'published', logLevel: 'silent', build: { outDir, emptyOutDir: true } });
}, 300_000);

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

const readJson = (path: string): unknown => JSON.parse(readFileSync(join(outDir, path), 'utf8'));

describe('the build writes the files a published build needs', () => {
  it('dist/manifest.json is the game manifest', () => {
    expect(gameManifestSchema.parse(readJson('manifest.json'))).toEqual({
      ...manifest,
      sdk: resolvedSdk(manifest.sdk, ownSdkVersion()),
    });
  });

  it('declares an editor with every setting of the game, and nothing wrong with it', () => {
    const built = readJson('manifest.json') as { controls: { id: string }[] };
    expect(createGame().module.controls).toBe(controls);
    expect(built.controls.map(({ id }) => id)).toEqual(controls.map(({ id }) => id));
    expect(editorProblems(built, built.controls)).toEqual([]);
  });

  it('dist/design/design.json is the folded template design', () => {
    const design = DesignDocSchema.parse(readJson('design/design.json'));
    expect(design.entities).toEqual(DEFAULT_DESIGN.entities);
    expect(design.globals).toMatchObject({
      ...DEFAULT_DESIGN.globals,
      'scenery.settings': { version: 1, terrain: [], lighting: 'warm-forest' },
    });
  });

  it('dist/credits.json names every pack of the assets lock', () => {
    const lock = AssetsLockSchema.parse(JSON.parse(readFileSync(join(root, 'assets.lock.json'), 'utf8')));
    expect(creditsDocumentSchema.parse(readJson('credits.json'))).toEqual(creditsFromLock(lock));
  });

  /* `@gm/sdk/three` holds more than a game uses. The template has no pixel characters and no Rapier. */
  it('carries nothing of the SDK that the game does not call', () => {
    const scripts = readdirSync(outDir, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const path of scripts) {
      const text = readFileSync(join(outDir, path), 'utf8');
      for (const part of ['Pixel character system is disposed', 'rapier'])
        expect(text.toLowerCase().includes(part.toLowerCase()), `${part} in ${path}`).toBe(false);
    }
  });
});
