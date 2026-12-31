import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { madePicture, trimMadePictures } from '../src/pictures/made-pictures.js';

function folder() {
  const root = mkdtempSync(join(tmpdir(), 'made-pictures-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

it('makes a picture once, shares the work, and makes it again when the kept copy is damaged or gone', async () => {
  const directory = join(folder(), 'kept');
  const make = vi.fn(async () => Buffer.from('picture'));
  const get = () => madePicture(directory, 'recipe', make);
  expect((await Promise.all([get(), get()])).map(String)).toEqual(['picture', 'picture']);
  expect(String(await get())).toBe('picture');
  expect(make).toHaveBeenCalledTimes(1);
  const [name] = readdirSync(directory);
  writeFileSync(join(directory, name!), 'damaged');
  expect(String(await get())).toBe('picture');
  rmSync(directory, { recursive: true });
  expect(String(await get())).toBe('picture');
  expect(make).toHaveBeenCalledTimes(3);
});

it('keeps no failure, and still answers when nothing can be kept', async () => {
  const root = folder();
  const directory = join(root, 'kept');
  await expect(madePicture(directory, 'bad', async () => Promise.reject(new Error('no')))).rejects.toThrow('no');
  expect(String(await madePicture(directory, 'bad', async () => Buffer.from('now')))).toBe('now');
  writeFileSync(join(root, 'file'), '');
  expect(String(await madePicture(join(root, 'file'), 'recipe', async () => Buffer.from('made')))).toBe('made');
});

it('drops the least recently used copies over the limit and leaves every other file alone', async () => {
  const directory = folder();
  const [old, recent] = ['a'.repeat(64), 'b'.repeat(64)];
  const abandoned = `${old}.x.tmp`;
  for (const [name, at] of [
    [old, 1],
    [recent, 2],
    [abandoned, 1],
    ['original.png', 1],
  ] as const) {
    writeFileSync(join(directory, name), Buffer.alloc(100));
    utimesSync(join(directory, name), at, at);
  }
  await trimMadePictures(directory, 150);
  expect([old, recent, abandoned, 'original.png'].map((name) => existsSync(join(directory, name)))).toEqual([
    false,
    true,
    false,
    true,
  ]);
});
