import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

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

it('makes the copy again when somebody deleted it', async () => {
  await install('1.0');
  const claude = find();
  await claude();
  await rm(own);
  expect(await claude()).toBe(own);
  expect(await readFile(own, 'utf8')).toContain('1.0');
});

// Each try writes over 300 MB, and an API that ends in the middle leaves its half.
it('does not fill the disk with copies that fail', async () => {
  const left = `${own}.999`;
  await mkdir(join(own, '..'), { recursive: true });
  await writeFile(left, 'half');
  await utimes(left, new Date(0), new Date(0));
  await install('broken', 1);
  const log = vi.fn();
  const claude = ownClaude({ home, path: `${join(home, 'shared')}:${system}`, log });
  expect(await claude()).toBe('claude');
  await install('1.0');
  expect(await claude()).toBe('claude');
  expect(log).toHaveBeenCalledOnce();
  expect(await readdir(join(own, '..'))).toEqual([]);
});

it('uses the shared CLI until a copy can be made, and makes one copy for messages at once', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => void vi.useRealTimers());
  await install('half written', 1);
  const claude = find();
  expect(await claude()).toBe('claude');
  await install('1.0');
  vi.setSystemTime(Date.now() + 6 * 60_000);
  expect(await Promise.all([claude(), claude()])).toEqual([own, own]);
});
