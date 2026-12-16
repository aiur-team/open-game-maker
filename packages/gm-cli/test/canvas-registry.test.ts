import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');
const canvasDir = join(root, 'docs/design/ux-canvas');
const formatter = join(canvasDir, 'tools/canvas_registry.py');
const prototype = join(canvasDir, 'tools/build-proto.py');
const registry = join(canvasDir, 'project/canvas.json');
const scratch: string[] = [];

function tempDir() {
  const dir = mkdtempSync(join(process.env.OGM_TEST_HOME || tmpdir(), 'canvas-registry-'));
  scratch.push(dir);
  return dir;
}

function format(path: string, action = '--write') {
  return spawnSync('python3', [formatter, action, path], { encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it('normalizes the registry without changing values or the visual board order', () => {
  const path = join(tempDir(), 'canvas.json');
  const canvas = {
    v: 3,
    pages: [{ id: 'page', name: 'Café' }],
    boards: { 'Z.dc.html': { title: 'Z' }, 'A.dc.html': { title: 'A\nB' } },
    order: ['Z.dc.html', 'A.dc.html'],
    notes: { z: { text: 'last' }, a: { text: 'first' } },
  };
  writeFileSync(path, JSON.stringify(canvas));
  expect(format(path, '--check').status).not.toBe(0);
  expect(format(path).status).toBe(0);
  const formatted = readFileSync(path, 'utf8');
  expect(JSON.parse(formatted)).toEqual(canvas);
  expect(formatted.indexOf('"A.dc.html":')).toBeLessThan(formatted.indexOf('"Z.dc.html":'));
  expect(formatted.indexOf('"z":')).toBeLessThan(formatted.indexOf('"a":'));
  expect(format(path, '--check').status).toBe(0);
  expect(format(path).status).toBe(0);
  expect(readFileSync(path, 'utf8')).toBe(formatted);

  writeFileSync(path, formatted.replace('"A.dc.html":', '"z.dc.html":'));
  expect(format(path, '--check').status).not.toBe(0);
});

it('rejects duplicate keys rather than silently discarding an entry', () => {
  const path = join(tempDir(), 'canvas.json');
  const input = '{"boards":{"A":{},"A":{"x":1}},"order":[]}';
  writeFileSync(path, input);
  const result = format(path);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('duplicate key');
  expect(readFileSync(path, 'utf8')).toBe(input);
});

it('rejects carriage-return-only files that Git sees as a single line', () => {
  const path = join(tempDir(), 'canvas.json');
  writeFileSync(path, '{"boards":{"A":{}},"order":[]}');
  expect(format(path).status).toBe(0);
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('\n', '\r'));
  expect(format(path, '--check').status).not.toBe(0);
});

it('preserves escaped lone surrogates when rewriting a manifest', () => {
  const path = join(tempDir(), 'canvas.json');
  writeFileSync(path, '{"boards":{"A":{"title":"\\ud800"}},"order":[]}');
  const result = format(path);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(readFileSync(path, 'utf8')).boards.A.title.charCodeAt(0)).toBe(0xd800);
  expect(format(path, '--check').status).toBe(0);
});

it('keeps a manifest symlink while formatting its target', () => {
  const dir = tempDir();
  const target = join(dir, 'target.json');
  const link = join(dir, 'canvas.json');
  writeFileSync(target, '{"boards":{"A":{}},"order":[]}');
  symlinkSync(target, link);
  expect(format(link).status).toBe(0);
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(format(target, '--check').status).toBe(0);
});

it('writes a conforming registry when the prototype builder adds its index board', () => {
  const dir = tempDir();
  writeFileSync(
    join(dir, 'prototype-links.json'),
    JSON.stringify({ screens: [], links: {}, redirects: {}, index: 'Screens' }),
  );
  writeFileSync(
    join(dir, 'canvas.json'),
    JSON.stringify({
      boards: { 'Coverage.dc.html': { x: 0, y: 0, w: 100, page: 'review' }, Existing: { title: '\ud800' } },
      order: ['Coverage.dc.html', 'Existing'],
    }),
  );
  execFileSync('python3', [prototype, dir], { cwd: root });
  const canvasPath = join(dir, 'canvas.json');
  expect(format(canvasPath, '--check').status).toBe(0);
  const canvas = JSON.parse(readFileSync(canvasPath, 'utf8'));
  expect(canvas.boards['Screens.dc.html']).toBeDefined();
  expect(canvas.order).toEqual(['Coverage.dc.html', 'Screens.dc.html', 'Existing']);
  expect(canvas.boards.Existing.title.charCodeAt(0)).toBe(0xd800);
});

it('merges separate board additions and their order entries', () => {
  const dir = tempDir();
  const base = JSON.parse(readFileSync(registry, 'utf8'));
  const paths = ['base', 'ours', 'theirs'].map((name) => join(dir, name));
  const variants = [structuredClone(base), structuredClone(base), structuredClone(base)];
  variants[1].boards['AardvarkTest.dc.html'] = { x: 1, y: 2, w: 3, h: 4, page: 'start' };
  variants[1].order.splice(12, 0, 'AardvarkTest.dc.html');
  variants[2].boards['ZebraTest.dc.html'] = { x: 5, y: 6, w: 7, h: 8, page: 'review' };
  variants[2].order.splice(280, 0, 'ZebraTest.dc.html');
  paths.forEach((path, index) => {
    writeFileSync(path, JSON.stringify(variants[index]));
    expect(format(path).status).toBe(0);
  });
  const merged = spawnSync('git', ['merge-file', '-p', paths[1], paths[0], paths[2]], { encoding: 'utf8' });
  expect(merged.status, merged.stderr).toBe(0);
  const result = JSON.parse(merged.stdout);
  expect(result.boards['AardvarkTest.dc.html']).toEqual(variants[1].boards['AardvarkTest.dc.html']);
  expect(result.boards['ZebraTest.dc.html']).toEqual(variants[2].boards['ZebraTest.dc.html']);
  expect(result.order).toContain('AardvarkTest.dc.html');
  expect(result.order).toContain('ZebraTest.dc.html');
  const mergedPath = join(dir, 'merged');
  writeFileSync(mergedPath, merged.stdout);
  expect(format(mergedPath, '--check').status).toBe(0);
});
