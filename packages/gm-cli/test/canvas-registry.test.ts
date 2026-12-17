import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  exportCanvas,
  fixture,
  importCanvas,
  prototype,
  root,
  run,
  tempDir,
  tool,
} from './canvas-registry-test-helpers.js';

it('round trips the complete canvas and writes only a new board when importing an addition', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  expect(exportCanvas(project)).toEqual(canvas);
  const before = Object.fromEntries(
    readdirSync(join(dir, 'boards')).map((name) => [name, readFileSync(join(dir, 'boards', name), 'utf8')]),
  );
  const next = structuredClone(canvas);
  next.boards['B.dc.html'] = { ...next.boards['A.dc.html'], title: 'New' };
  next.order.splice(1, 0, 'B.dc.html');
  importCanvas(project, next);
  expect(exportCanvas(project)).toEqual(next);
  for (const [name, contents] of Object.entries(before)) {
    expect(readFileSync(join(dir, 'boards', name), 'utf8')).toBe(contents);
  }
  expect(readdirSync(join(dir, 'boards'))).toContain('B.dc.html.json');
  expect(run(project, '--check').status).toBe(0);
});

it('rejects stray single-file manifests, malformed boards and duplicate ids', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  importCanvas(project, fixture());
  const board = join(dir, 'boards', 'A.dc.html.json');
  const contents = readFileSync(board, 'utf8');
  writeFileSync(board, '{"id":"A.dc.html","board":{}}');
  expect(run(project, '--check').status).not.toBe(0);
  writeFileSync(board, contents);
  writeFileSync(join(dir, 'boards', 'Duplicate.dc.html.json'), contents);
  expect(run(project, '--check').stderr).toContain('duplicate');
  rmSync(join(dir, 'boards', 'Duplicate.dc.html.json'));
  writeFileSync(join(project, 'canvas.json'), '{}');
  expect(run(project, '--check').stderr).toContain('canvas.json');
});

it('rejects an incomplete artifact import without dropping any existing boards', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const input = join(dir, 'partial.json');
  const partial = structuredClone(canvas);
  delete partial.boards['Hidden.dc.html'];
  writeFileSync(input, JSON.stringify(partial));
  expect(run(project, '--import', input).status).not.toBe(0);
  expect(exportCanvas(project)).toEqual(canvas);
});

it('writes only the new index board when building the click-through prototype', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  importCanvas(project, fixture());
  writeFileSync(
    join(project, 'prototype-links.json'),
    JSON.stringify({ screens: [], links: {}, redirects: {}, index: 'Screens' }),
  );
  const before = readFileSync(join(dir, 'boards', 'A.dc.html.json'), 'utf8');
  execFileSync('python3', [prototype, project], { cwd: root });
  const canvas = exportCanvas(project);
  expect(canvas.boards['Screens.dc.html']).toBeDefined();
  expect(canvas.order.at(-1)).toBe('Screens.dc.html');
  expect(readFileSync(join(dir, 'boards', 'A.dc.html.json'), 'utf8')).toBe(before);
  expect(run(project, '--check').status).toBe(0);
});

it('merges two branches adding adjacent ids at the same position without a conflict', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'base');
  git('config', 'user.name', 'Registry Test');
  git('config', 'user.email', 'registry-test@example.invalid');
  git('add', 'project', 'boards');
  git('commit', '-q', '-m', 'base');
  for (const [branch, id] of [
    ['first', 'AA.dc.html'],
    ['second', 'AB.dc.html'],
  ]) {
    git('checkout', '-q', '-b', branch, 'base');
    const addition = structuredClone(canvas);
    addition.boards[id] = { ...addition.boards['A.dc.html'], title: id };
    addition.order.splice(1, 0, id);
    importCanvas(project, addition);
    expect(git('status', '--porcelain').split('\n').filter(Boolean)).toEqual([
      `?? boards/${id}.json`,
      `?? project/${id}`,
    ]);
    git('add', 'boards', 'project');
    git('commit', '-q', '-m', branch);
  }
  git('merge', '-q', '--no-edit', 'first');
  const merged = exportCanvas(project);
  expect(merged.order).toEqual(['A.dc.html', 'AA.dc.html', 'AB.dc.html', 'C.dc.html']);
  expect(Object.keys(merged.boards)).toContain('AA.dc.html');
  expect(Object.keys(merged.boards)).toContain('AB.dc.html');
  expect(run(project, '--check').status).toBe(0);
  expect(existsSync(join(project, 'canvas.json'))).toBe(false);
  const before = Object.fromEntries(
    readdirSync(join(dir, 'boards')).map((name) => [name, readFileSync(join(dir, 'boards', name), 'utf8')]),
  );
  merged.boards['AAB.dc.html'] = { ...merged.boards['A.dc.html'], title: 'later' };
  merged.order.splice(2, 0, 'AAB.dc.html');
  importCanvas(project, merged);
  expect(exportCanvas(project).order).toEqual(['A.dc.html', 'AA.dc.html', 'AAB.dc.html', 'AB.dc.html', 'C.dc.html']);
  for (const [name, contents] of Object.entries(before)) {
    expect(readFileSync(join(dir, 'boards', name), 'utf8')).toBe(contents);
  }
});

it('rejects invalid JSON numbers and duplicate keys before changing a registry', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const input = join(dir, 'invalid.json');
  writeFileSync(input, '{"boards":{"A.dc.html":{},"A.dc.html":{}},"order":[]}');
  expect(run(project, '--import', input).stderr).toContain('duplicate key');
  writeFileSync(input, JSON.stringify(canvas).replace('"w":390', '"w":1e999'));
  expect(run(project, '--import', input).stderr).toContain('invalid JSON number');
  expect(exportCanvas(project)).toEqual(canvas);
  expect(run(project, '--export', join(project, 'canvas.json')).status).not.toBe(0);
  expect(run(project, '--export', join(dir, 'canvas.json')).status).not.toBe(0);
});

it('rejects incomplete metadata and overlong ids without changing existing files', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const input = join(dir, 'invalid-import.json');
  const withoutMetadata = { boards: canvas.boards, order: canvas.order };
  writeFileSync(input, JSON.stringify(withoutMetadata));
  expect(run(project, '--import', input).status).not.toBe(0);
  expect(exportCanvas(project)).toEqual(canvas);
  const next = structuredClone(canvas);
  next.boards['A.dc.html'].title = 'must not be written';
  const longId = `${'x'.repeat(260)}.dc.html`;
  next.boards[longId] = { ...next.boards['A.dc.html'] };
  next.order.push(longId);
  writeFileSync(input, JSON.stringify(next));
  expect(run(project, '--import', input).status).not.toBe(0);
  expect(exportCanvas(project)).toEqual(canvas);
});

it('rejects missing artboards, invalid pages, and dangling legacy manifests', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  importCanvas(project, fixture());
  rmSync(join(project, 'A.dc.html'));
  expect(run(project, '--check').status).not.toBe(0);
  writeFileSync(join(project, 'A.dc.html'), '');
  const path = join(dir, 'boards', 'A.dc.html.json');
  const original = readFileSync(path, 'utf8');
  const broken = JSON.parse(original);
  broken.board.page = 'nonexistent';
  writeFileSync(path, JSON.stringify(broken));
  expect(run(project, '--check').status).not.toBe(0);
  writeFileSync(path, original);
  symlinkSync(join(dir, 'missing.json'), join(project, 'canvas.json'));
  expect(run(project, '--check').status).not.toBe(0);
});

it('computes different stable ranks for independent additions after the same board', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  importCanvas(project, fixture());
  const first = run(project, '--rank-after', 'A.dc.html', '--board-id', 'AA.dc.html');
  const second = run(project, '--rank-after', 'A.dc.html', '--board-id', 'AB.dc.html');
  expect(first.status, first.stderr).toBe(0);
  expect(second.status, second.stderr).toBe(0);
  expect(JSON.parse(first.stdout)).not.toEqual(JSON.parse(second.stdout));
  expect(run(project, '--rank-after', 'A.dc.html', '--board-id', 'AA.dc.html').stdout).toBe(first.stdout);
});

it('rolls back existing files if a multi-file import fails during replacement', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const next = structuredClone(canvas);
  next.notes['new-note'] = { text: 'new', page: 'start' };
  next.boards['A.dc.html'].title = 'changed';
  const input = join(dir, 'retry.json');
  writeFileSync(input, JSON.stringify(next));
  const script = `
import importlib.util, pathlib, sys
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
registry = importlib.util.module_from_spec(spec)
spec.loader.exec_module(registry)
original = registry.os.replace
calls = 0
def fail_once(src, dest):
    global calls
    calls += 1
    if calls == 2:
        raise (KeyboardInterrupt if sys.argv[4] == 'interrupt' else OSError)('injected replacement failure')
    return original(src, dest)
registry.os.replace = fail_once
try:
    registry.write_canvas(pathlib.Path(sys.argv[2]), registry.read_json(pathlib.Path(sys.argv[3])))
except (OSError, KeyboardInterrupt):
    pass
else:
    raise AssertionError('expected an injected failure')
`;
  for (const failure of ['error', 'interrupt']) {
    execFileSync('python3', ['-c', script, tool, project, input, failure]);
    expect(exportCanvas(project)).toEqual(canvas);
  }
});

it('round trips an empty canvas and an id at the filesystem component limit', () => {
  const emptyDir = tempDir();
  const emptyProject = join(emptyDir, 'project');
  const emptyCanvas = { v: 3, pages: [], notes: {}, boards: {}, order: [] };
  importCanvas(emptyProject, emptyCanvas);
  expect(exportCanvas(emptyProject)).toEqual(emptyCanvas);
  expect(run(emptyProject, '--check').status).toBe(0);

  const dir = tempDir();
  const project = join(dir, 'project');
  const id = `${'x'.repeat(242)}.dc.html`;
  const canvas = fixture();
  canvas.boards[id] = { ...canvas.boards['A.dc.html'], title: 'long id' };
  canvas.order.push(id);
  importCanvas(project, canvas);
  expect(exportCanvas(project)).toEqual(canvas);
  expect(run(project, '--check').status).toBe(0);
});

it('refuses incomplete artboard imports and first imports beside a legacy manifest', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const next = structuredClone(canvas);
  next.boards['Missing.dc.html'] = { ...next.boards['A.dc.html'], title: 'missing' };
  next.order.push('Missing.dc.html');
  const input = join(dir, 'missing.json');
  writeFileSync(input, JSON.stringify(next));
  expect(run(project, '--import', input).stderr).toContain('missing artboards');
  expect(exportCanvas(project)).toEqual(canvas);

  const fresh = tempDir();
  const freshProject = join(fresh, 'project');
  mkdirSync(freshProject);
  writeFileSync(join(freshProject, 'canvas.json'), '{}');
  const empty = join(fresh, 'empty.json');
  writeFileSync(empty, JSON.stringify({ v: 3, pages: [], notes: {}, boards: {}, order: [] }));
  expect(run(freshProject, '--import', empty).stderr).toContain('canvas.json');
  expect(existsSync(join(freshProject, 'canvas-meta.json'))).toBe(false);
});

it('keeps generating ranks after repeated insertions with long valid ids', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  for (let i = 0; i < 12; i++) {
    const id = `${String(i).padStart(2, '0')}${'x'.repeat(228)}.dc.html`;
    canvas.boards[id] = { ...canvas.boards['A.dc.html'], title: `board ${i}` };
    canvas.order.splice(1, 0, id);
    importCanvas(project, canvas);
  }
  expect(exportCanvas(project)).toEqual(canvas);
  expect(run(project, '--check').status).toBe(0);
});

it('merges independent first boards in an initially empty registry', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const empty = { v: 3, pages: [{ id: 'start', name: 'Start' }], notes: {}, boards: {}, order: [] as string[] };
  importCanvas(project, empty);
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'base');
  git('config', 'user.name', 'Registry Test');
  git('config', 'user.email', 'registry-test@example.invalid');
  git('add', 'boards', 'project');
  git('commit', '-q', '-m', 'empty');
  for (const [branch, id] of [
    ['first', 'AA.dc.html'],
    ['second', 'AB.dc.html'],
  ]) {
    git('checkout', '-q', '-b', branch, 'base');
    const board = { x: 0, y: 0, w: 1, h: 1, title: id, page: 'start' };
    importCanvas(project, { ...empty, boards: { [id]: board }, order: [id] });
    git('add', 'boards', 'project');
    git('commit', '-q', '-m', branch);
  }
  git('merge', '-q', '--no-edit', 'first');
  expect(exportCanvas(project).order).toEqual(['AA.dc.html', 'AB.dc.html']);
  expect(run(project, '--check').status).toBe(0);
  const rank = run(project, '--rank-after', '@start', '--board-id', 'Before.dc.html');
  expect(rank.status, rank.stderr).toBe(0);
});

it('retains recovery copies when rollback itself fails', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const next = structuredClone(canvas);
  next.notes['new-note'] = { text: 'new', page: 'start' };
  next.boards['A.dc.html'].title = 'changed';
  const input = join(dir, 'retry.json');
  writeFileSync(input, JSON.stringify(next));
  const previous = readFileSync(join(dir, 'boards', 'A.dc.html.json'), 'utf8');
  const script = `
import importlib.util, pathlib, sys
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
registry = importlib.util.module_from_spec(spec)
spec.loader.exec_module(registry)
original = registry.os.replace
calls = 0
def fail_twice(src, dest):
    global calls
    calls += 1
    if calls in (2, 3):
        raise OSError('injected failure')
    return original(src, dest)
registry.os.replace = fail_twice
try:
    registry.write_canvas(pathlib.Path(sys.argv[2]), registry.read_json(pathlib.Path(sys.argv[3])))
except RuntimeError as error:
    assert 'backup:' in str(error)
else:
    raise AssertionError('expected a rollback failure')
`;
  execFileSync('python3', ['-c', script, tool, project, input]);
  const backups = readdirSync(join(dir, 'boards')).filter((name) => name.startsWith('.canvas-stage.'));
  expect(backups).toHaveLength(1);
  expect(readFileSync(join(dir, 'boards', backups[0]), 'utf8')).toBe(previous);
});

it('does not rewrite existing records when an import permutes object keys', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const meta = readFileSync(join(project, 'canvas-meta.json'), 'utf8');
  const before = Object.fromEntries(
    readdirSync(join(dir, 'boards')).map((name) => [name, readFileSync(join(dir, 'boards', name), 'utf8')]),
  );
  for (const id of Object.keys(canvas.boards)) {
    canvas.boards[id] = Object.fromEntries(Object.entries(canvas.boards[id]).reverse());
  }
  canvas.boards['B.dc.html'] = { ...canvas.boards['A.dc.html'], title: 'new' };
  canvas.order.splice(1, 0, 'B.dc.html');
  importCanvas(project, Object.fromEntries(Object.entries(canvas).reverse()));
  for (const [name, contents] of Object.entries(before)) {
    expect(readFileSync(join(dir, 'boards', name), 'utf8')).toBe(contents);
  }
  expect(readFileSync(join(project, 'canvas-meta.json'), 'utf8')).toBe(meta);
});

it('preserves an independent insertion when another branch reorders boards', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'base');
  git('config', 'user.name', 'Registry Test');
  git('config', 'user.email', 'registry-test@example.invalid');
  git('add', 'boards', 'project');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'add');
  const added = structuredClone(canvas);
  added.boards['B.dc.html'] = { ...added.boards['A.dc.html'], title: 'new' };
  added.order.splice(1, 0, 'B.dc.html');
  importCanvas(project, added);
  git('add', 'boards', 'project');
  git('commit', '-q', '-m', 'add');
  git('checkout', '-q', '-b', 'reorder', 'base');
  const reordered = structuredClone(canvas);
  reordered.order = ['C.dc.html', 'A.dc.html'];
  importCanvas(project, reordered);
  git('add', 'boards', 'project');
  git('commit', '-q', '-m', 'reorder');
  git('merge', '-q', '--no-edit', 'add');
  expect(exportCanvas(project).order).toEqual(['C.dc.html', 'A.dc.html', 'B.dc.html']);
  expect(run(project, '--check').status).toBe(0);
});
