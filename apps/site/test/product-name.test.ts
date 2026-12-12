import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

it('keeps the retired product name out of active text', () => {
  const root = resolve(import.meta.dirname, '../../..');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);
  const historical = /^(?:prototypes\/|docs\/(?:handoff|research|plans\/ogm-v1-build)\/|docs\/spec\/.*-v0\.)/;
  // The canvas source is kept byte-for-byte. Its boards are design references and are never served by the site.
  const canvasBoard = /^docs\/design\/site-canvas\/[^/]+\.dc\.html$/;
  const retiredName = new RegExp(`Maker ${'2000'}`, 'i');
  const matches = files.filter((file) => {
    if (historical.test(file) || canvasBoard.test(file) || !lstatSync(resolve(root, file)).isFile()) return false;
    const content = readFileSync(resolve(root, file));
    return !content.includes(0) && retiredName.test(content.toString('utf8'));
  });
  expect(matches).toEqual([]);
}, 30000);
