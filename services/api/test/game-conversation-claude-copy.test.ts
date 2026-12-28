import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { ownClaude } from '../src/game-conversation/claude-copy.js';

let home: string;
let own: string;
const system = '/usr/bin:/bin';
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'claude-copy-'));
  own = join(home, '.local/state/ogm/conversation-claude/claude');
  await mkdir(join(home, 'shared'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

const install = (version: string, exit = 0) =>
  writeFile(join(home, 'shared/claude'), `#!/bin/sh\necho ${version}\nexit ${exit}\n`, { mode: 0o755 });
const find = () => ownClaude({ home, path: `${join(home, 'shared')}:${system}` });

// Ten open sessions reinstall the shared CLI every few minutes; 14 messages in one night found it gone.
it('keeps answering from its own copy while the shared CLI is gone, broken or newer', async () => {
  await install('1.0');
  const claude = find();
  expect(await claude()).toBe(own);
  await rm(join(home, 'shared/claude'));
  expect(await claude()).toBe(own);
  await install('broken', 1);
  expect(await find()()).toBe(own);
  await install('2.0');
  expect(await find()()).toBe(own);
  expect(await readFile(own, 'utf8')).toContain('1.0');
});

it('takes a new version after a month, and only one that starts', async () => {
  await install('1.0');
  await find()();
  const old = new Date(Date.now() - 31 * 86_400_000);
  await utimes(own, old, old);
  await install('broken', 1);
  expect(await find()()).toBe(own);
  expect(await readFile(own, 'utf8')).toContain('1.0');
  await install('2.0');
  await find()();
  expect(await readFile(own, 'utf8')).toContain('2.0');
});

it('uses the shared CLI until a copy can be made, and makes one copy for messages at once', async () => {
  await install('half written', 1);
  const claude = find();
  expect(await claude()).toBe('claude');
  await install('1.0');
  expect(await Promise.all([claude(), claude()])).toEqual([own, own]);
});
