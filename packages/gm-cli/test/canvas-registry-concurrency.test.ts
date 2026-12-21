import { execFileSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { exportCanvas, fixture, importCanvas, run, tempDir, tool } from './canvas-registry-test-helpers.js';

it('rolls back imports interrupted by SIGTERM or SIGHUP after replacement', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const next = structuredClone(canvas);
  next.notes['new-note'] = { text: 'new', page: 'start' };
  next.boards['A.dc.html'].title = 'changed';
  const input = join(dir, 'signal-input.json');
  writeFileSync(input, JSON.stringify(next));
  const script = `
import os, pathlib, signal, subprocess, sys, time
marker = pathlib.Path(sys.argv[4])
worker = r"""
import importlib.util, pathlib, sys, time
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
original = r.os.replace
calls = 0
def pause(src, dst):
    global calls
    calls += 1
    result = original(src, dst)
    if calls == 1:
        pathlib.Path(sys.argv[4]).touch()
        while True: time.sleep(0.01)
    return result
r.os.replace = pause
r.write_canvas(pathlib.Path(sys.argv[2]), r.read_json(pathlib.Path(sys.argv[3])))
"""
p = subprocess.Popen([sys.executable, '-c', worker, *sys.argv[1:]], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    deadline = time.monotonic() + 10
    while not marker.exists() and time.monotonic() < deadline:
        if p.poll() is not None: raise AssertionError('writer exited before pausing')
        time.sleep(0.01)
    assert marker.exists(), 'writer did not pause'
    os.kill(p.pid, getattr(signal, sys.argv[5]))
    assert p.wait(timeout=10) != 0
finally:
    if p.poll() is None: p.kill(); p.wait()
`;
  for (const sig of ['SIGTERM', 'SIGHUP']) {
    execFileSync('python3', ['-c', script, tool, project, input, join(dir, `signal-ready-${sig}`), sig], {
      timeout: 25000,
    });
    expect(exportCanvas(project)).toEqual(canvas);
  }
  expect(readdirSync(join(dir, 'boards')).some((name) => name.startsWith('.canvas-stage.'))).toBe(false);
});

it('serializes concurrent imports and readers across rollback', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const first = structuredClone(canvas);
  first.notes['first-note'] = { text: 'first', page: 'start' };
  first.boards['A.dc.html'].title = 'first';
  const second = structuredClone(canvas);
  second.notes['second-note'] = { text: 'second', page: 'start' };
  second.boards['A.dc.html'].title = 'second';
  const firstInput = join(dir, 'first.json');
  const secondInput = join(dir, 'second.json');
  writeFileSync(firstInput, JSON.stringify(first));
  writeFileSync(secondInput, JSON.stringify(second));
  const script = `
import pathlib, subprocess, sys, time
marker, release = pathlib.Path(sys.argv[5]), pathlib.Path(sys.argv[6])
worker = r"""
import importlib.util, pathlib, sys, time
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
original = r.os.replace
calls = 0
def fail(src, dst):
    global calls
    calls += 1
    if calls == 2:
        pathlib.Path(sys.argv[4]).touch()
        while not pathlib.Path(sys.argv[5]).exists(): time.sleep(0.01)
        raise OSError('injected failure')
    return original(src, dst)
r.os.replace = fail
try: r.write_canvas(pathlib.Path(sys.argv[2]), r.read_json(pathlib.Path(sys.argv[3])))
except OSError: pass
else: raise AssertionError('expected failure')
"""
a = subprocess.Popen([sys.executable, '-c', worker, sys.argv[1], sys.argv[2], sys.argv[3], str(marker), str(release)])
children = [a]
try:
    deadline = time.monotonic() + 10
    while not marker.exists() and time.monotonic() < deadline:
        if a.poll() is not None: raise AssertionError('writer exited before pausing')
        time.sleep(0.01)
    assert marker.exists(), 'writer did not pause'
    b = subprocess.Popen([sys.executable, sys.argv[1], '--project', sys.argv[2], '--import', sys.argv[4]], stderr=subprocess.PIPE)
    reader = subprocess.Popen([sys.executable, sys.argv[1], '--project', sys.argv[2], '--export', '-'], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    children.extend([b, reader]); time.sleep(0.2)
    assert b.poll() is None and reader.poll() is None, 'another operation bypassed the lock'
    release.touch()
    assert a.wait(timeout=10) == 0
    assert b.wait(timeout=10) == 0, b.stderr.read()
    assert reader.wait(timeout=10) == 0, reader.stderr.read()
finally:
    release.touch()
    for child in children:
        if child.poll() is None: child.kill(); child.wait()
`;
  execFileSync(
    'python3',
    ['-c', script, tool, project, firstInput, secondInput, join(dir, 'locked'), join(dir, 'release')],
    { timeout: 30000 },
  );
  expect(exportCanvas(project)).toEqual(second);
});

it('merges matching reorders with independent boards inserted before the moved board', () => {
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
  for (const [branch, id] of [
    ['first', 'X.dc.html'],
    ['second', 'Y.dc.html'],
  ]) {
    git('checkout', '-q', '-b', branch, 'base');
    const next = structuredClone(canvas);
    next.boards[id] = { ...next.boards['A.dc.html'], title: id };
    next.order = [id, 'C.dc.html', 'A.dc.html'];
    importCanvas(project, next);
    git('add', 'boards', 'project');
    git('commit', '-q', '-m', branch);
  }
  git('merge', '-q', '--no-edit', 'first');
  expect(exportCanvas(project).order).toEqual(['X.dc.html', 'Y.dc.html', 'C.dc.html', 'A.dc.html']);
  expect(run(project, '--check').status).toBe(0);
});

it('cleans a staging file when SIGTERM arrives during its creation', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const next = structuredClone(canvas);
  next.boards['A.dc.html'].title = 'changed';
  const input = join(dir, 'signal-during-stage.json');
  writeFileSync(input, JSON.stringify(next));
  const script = `
import importlib.util, os, pathlib, signal, sys
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
original = r.tempfile.NamedTemporaryFile
sent = False
def terminate(*args, **kwargs):
    global sent
    result = original(*args, **kwargs)
    if not sent:
        sent = True
        os.kill(os.getpid(), signal.SIGTERM)
    return result
r.tempfile.NamedTemporaryFile = terminate
try: r.write_canvas(pathlib.Path(sys.argv[2]), r.read_json(pathlib.Path(sys.argv[3])))
except InterruptedError: pass
else: raise AssertionError('expected SIGTERM')
`;
  execFileSync('python3', ['-c', script, tool, project, input]);
  expect(exportCanvas(project)).toEqual(canvas);
  for (const location of [project, join(dir, 'boards')]) {
    expect(readdirSync(location).some((name) => name.startsWith('.canvas-stage.'))).toBe(false);
  }
});

it('rejects a stale prototype snapshot when an extension value changes JSON type', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  canvas.boards['A.dc.html'].is_interactive = true;
  importCanvas(project, canvas);
  const snapshot = join(dir, 'snapshot.json');
  writeFileSync(snapshot, JSON.stringify(canvas));
  const changed = structuredClone(canvas);
  changed.boards['A.dc.html'].is_interactive = 1;
  importCanvas(project, changed);
  const script = `
import importlib.util, pathlib, sys
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
old = r.read_json(pathlib.Path(sys.argv[3]))
try: r.write_canvas(pathlib.Path(sys.argv[2]), old, expected=old)
except ValueError as error: assert 'registry changed' in str(error)
else: raise AssertionError('expected stale snapshot rejection')
`;
  execFileSync('python3', ['-c', script, tool, project, snapshot]);
  expect(exportCanvas(project)).toEqual(changed);
});

it('preserves a direct edit made while an import is being prepared', () => {
  const dir = tempDir();
  const project = join(dir, 'project');
  const canvas = fixture();
  importCanvas(project, canvas);
  const input = join(dir, 'unchanged-import.json');
  writeFileSync(input, JSON.stringify(canvas));
  const script = `
import importlib.util, json, pathlib, sys
spec = importlib.util.spec_from_file_location('registry', sys.argv[1])
r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
original = r.write_files
def concurrent(items, expected=None):
    board = pathlib.Path(sys.argv[2]).parent / 'boards' / 'A.dc.html.json'
    record = json.loads(board.read_text()); record['board']['title'] = 'direct edit'
    board.write_text(json.dumps(record))
    return original(items, expected=expected)
r.write_files = concurrent
try: r.write_canvas(pathlib.Path(sys.argv[2]), r.read_json(pathlib.Path(sys.argv[3])))
except ValueError as error: assert 'changed during import' in str(error)
else: raise AssertionError('expected concurrent edit rejection')
`;
  execFileSync('python3', ['-c', script, tool, project, input]);
  expect(exportCanvas(project).boards['A.dc.html'].title).toBe('direct edit');
});
