import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { readJsonl } from '../src/jsonl.js';
import { nodePlatform } from '../src/node.js';
import { devicePath } from '../src/platform.js';

it('writes the device layout, backs up the previous save, and repairs a partial append', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'ogm-device-'));
  try {
    const { fs, root } = nodePlatform(join(temporary, 'OGM'));
    const save = devicePath(root, 'data', 'game', 'saves', 'profile', 'auto.json');
    const scores = devicePath(root, 'data', 'game', 'scores.jsonl');
    fs.mkdirp(devicePath(root, 'data', 'game', 'saves', 'profile'));
    fs.writeAtomic(save, '{"level":1}', { backup: true });
    fs.writeAtomic(save, '{"level":2}', { backup: true });
    fs.appendText(scores, '{"score":10}\n{"score":');
    const text = fs.readText(scores)!;
    const partial = readJsonl(text);
    expect(partial.tornTail).toBe(true);
    fs.writeAtomic(scores, text.slice(0, partial.committedLength));
    fs.appendText(scores, '{"score":20}\n');
    expect(readJsonl(fs.readText(scores)!).records).toEqual([{ score: 10 }, { score: 20 }]);
    expect(fs.readText(save)).toBe('{"level":2}');
    expect(fs.readText(`${save}.bak`)).toBe('{"level":1}');
    expect(fs.list(devicePath(root, 'data', 'game'))).toEqual(['saves', 'scores.jsonl']);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

it('keeps the adapter inside its selected device directory', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'ogm-device-'));
  try {
    const { fs, root } = nodePlatform(join(temporary, 'OGM'));
    symlinkSync(temporary, join(root, 'linked'), 'dir');
    expect(() => fs.writeAtomic('../outside', 'sentinel')).toThrow('outside its root');
    expect(() => fs.readText('linked/outside')).toThrow('symbolic link');
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
