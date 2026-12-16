import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect } from 'vitest';

export const root = resolve(import.meta.dirname, '../../..');
export const tool = join(root, 'docs/design/ux-canvas/tools/canvas_registry.py');
export const prototype = join(root, 'docs/design/ux-canvas/tools/build-proto.py');
const scratch: string[] = [];

export function tempDir() {
  const dir = mkdtempSync(join(process.env.OGM_TEST_HOME || tmpdir(), 'canvas-registry-'));
  scratch.push(dir);
  return dir;
}

export function run(project: string, ...args: string[]) {
  return spawnSync('python3', [tool, ...args, '--project', project], { encoding: 'utf8' });
}

export function importCanvas(project: string, canvas: object) {
  mkdirSync(project, { recursive: true });
  for (const id of Object.keys((canvas as { boards: Record<string, unknown> }).boards)) {
    if (!existsSync(join(project, id))) writeFileSync(join(project, id), '');
  }
  const input = join(project, '..', 'input.json');
  writeFileSync(input, JSON.stringify(canvas));
  const result = run(project, '--import', input);
  expect(result.status, result.stderr).toBe(0);
}

export function exportCanvas(project: string) {
  const result = run(project, '--export', '-');
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}

export function fixture() {
  const frame = { x: 0, y: 0, w: 390, h: 844, title: 'Café', page: 'start' };
  return {
    v: 3,
    pages: [{ id: 'start', name: 'Start' }],
    boards: { 'A.dc.html': frame, 'C.dc.html': { ...frame, x: 500 }, 'Hidden.dc.html': frame },
    order: ['A.dc.html', 'C.dc.html'],
    notes: { title: { text: 'A note', page: 'start' } },
    designSystems: [],
  };
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
