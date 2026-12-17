import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { exportCanvas, fixture, importCanvas, root, tempDir, tool } from './canvas-registry-test-helpers.js';

it('fails the CI policy check for a shared canvas registry and names the import command', () => {
  const dir = tempDir();
  const canvasRoot = join(dir, 'docs/design/ux-canvas');
  const project = join(canvasRoot, 'project');
  const policy = '.github/scripts/check-ignore.mjs';
  mkdirSync(join(canvasRoot, 'tools'), { recursive: true });
  mkdirSync(dirname(join(dir, policy)), { recursive: true });
  copyFileSync(tool, join(canvasRoot, 'tools/canvas_registry.py'));
  for (const path of ['.gitignore', 'AGENTS.md', policy]) copyFileSync(join(root, path), join(dir, path));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  importCanvas(project, fixture());
  const canvas = JSON.stringify(exportCanvas(project));
  const check = () => spawnSync('node', [policy], { cwd: dir, encoding: 'utf8' });
  expect(check().status).toBe(0);
  mkdirSync(join(project, 'nested'));

  for (const [path, contents] of [
    [join(canvasRoot, 'canvas.json'), canvas],
    [join(project, 'canvas.json'), canvas],
    [join(project, 'renamed-registry.json'), canvas],
    [join(project, 'nested', 'backup.json'), canvas],
    [join(canvasRoot, 'old-registry.json'), '{"boards":{}}'],
    [join(canvasRoot, 'old-canvas.json'), canvas.replace('"order":', '"order":[],"order":')],
    [join(canvasRoot, 'broken-canvas.json'), '{'],
  ]) {
    writeFileSync(path, contents);
    const result = check();
    expect(result.status, path).not.toBe(0);
    expect(result.stderr).toContain(path);
    expect(result.stderr).toContain('canvas_registry.py --import');
    rmSync(path);
  }
});
