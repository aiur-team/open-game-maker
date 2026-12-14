import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { indexedMatch, writeCommandIndex } from '../src/command-index.js';
import { loadCommands, match } from '../src/registry.js';
import { tempDir } from './helpers.js';

const command = (name: string) =>
  `export const command = { name: '${name}', summary: 'test', flags: {}, async run() { return 0; } };`;

it('uses the scanned command index and falls back after a new command is dropped in', async () => {
  const dir = tempDir();
  mkdirSync(join(dir, 'demo'));
  writeFileSync(join(dir, 'demo', 'one.js'), command('demo one'));
  await writeCommandIndex(dir);
  expect((await indexedMatch(dir, ['demo', 'one', 'argument']))?.rest).toEqual(['argument']);
  writeFileSync(join(dir, 'demo', 'long.js'), command('demo one argument'));
  expect(await indexedMatch(dir, ['demo', 'one', 'argument'])).toBeNull();
  expect(match(await loadCommands(dir), ['demo', 'one', 'argument'])?.command.name).toBe('demo one argument');
});

it('refuses to index duplicate command names', async () => {
  const dir = tempDir();
  mkdirSync(join(dir, 'demo'));
  writeFileSync(join(dir, 'demo', 'one.js'), command('demo one'));
  writeFileSync(join(dir, 'demo', 'two.js'), command('demo one'));
  await expect(writeCommandIndex(dir)).rejects.toThrow(/duplicate command/);
});

it('falls back when the index omits a registered command', async () => {
  const dir = tempDir();
  mkdirSync(join(dir, 'demo'));
  writeFileSync(join(dir, 'demo', 'one.js'), command('demo one'));
  writeFileSync(join(dir, 'demo', 'long.js'), command('demo one argument'));
  await writeCommandIndex(dir);
  const path = join(dir, '.command-index.json');
  const index = JSON.parse(readFileSync(path, 'utf8')) as { commands: Record<string, string> };
  delete index.commands['demo one argument'];
  writeFileSync(path, JSON.stringify(index));
  expect(await indexedMatch(dir, ['demo', 'one', 'argument'])).toBeNull();
});
