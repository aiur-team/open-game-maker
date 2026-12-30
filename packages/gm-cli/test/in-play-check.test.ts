import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { inPlayWarnings } from '../src/in-play-check.js';
import { tempDir } from './helpers.js';

function game(files: Record<string, string>): string {
  const dir = tempDir();
  writeFileSync(join(dir, 'gm.manifest.json'), '{}');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

// #4945: a game that says nothing comes back to its title, so its maker hears how to say it; it never blocks.
it('hints once when the game never says whether the player is in play', () => {
  const [hint] = inPlayWarnings(game({ 'src/main.ts': 'start();' }));
  expect(hint).toMatch(/host\.setInPlay\(true\)/);
  expect(inPlayWarnings(game({ 'src/main.ts': 'start();' }))).toHaveLength(1);
});

it('is quiet for a game that says it, in TypeScript or in LÖVE', () => {
  expect(inPlayWarnings(game({ 'src/play/run.ts': 'host.setInPlay?.(true);' }))).toEqual([]);
  expect(inPlayWarnings(game({ 'src/main.lua': 'love.ogm.inPlay(false)' }))).toEqual([]);
});

it('does not count a test that calls it', () => {
  expect(inPlayWarnings(game({ 'src/main.ts': 'start();', 'src/main.test.ts': 'host.setInPlay(true);' }))).toHaveLength(
    1,
  );
});
