import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stageGameManifest } from '../src/stage-game-manifest.js';
import { tempDir } from './helpers.js';

it('retains the legacy source-manifest fallback and drops stale gallery metadata', () => {
  const root = tempDir('gm-stage-manifest-');
  const source = join(root, 'source.json');
  const target = join(root, 'manifest.json');
  writeFileSync(source, JSON.stringify({ id: 'game', uiLibrary: 'ui-library/old.html' }));
  expect(existsSync(target)).toBe(false);
  stageGameManifest(source, target);
  expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ id: 'game' });
  writeFileSync(target, JSON.stringify({ id: 'game' }));
  stageGameManifest(source, target);
  expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ id: 'game' });
});
