import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../editor-readiness.mjs', import.meta.url));

/** An artifacts folder with these builds, each `[game, build, manifest, published at]`. */
function artifacts(t, builds) {
  const root = mkdtempSync(join(tmpdir(), 'editor-readiness-'));
  t.after(() => rmSync(root, { recursive: true }));
  for (const [game, build, manifest, at] of builds) {
    const path = join(root, game, build);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    if (at === undefined) continue;
    writeFileSync(join(path, '.complete'), '');
    utimesSync(join(path, '.complete'), at, at);
  }
  return root;
}
const run = (root) => spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
const rows = ({ stdout }) => stdout.trim().split('\n').map((line) => line.split(/ {2,}/));
const control = (id, kind) => ({ id, widget: { kind } });

test('lists the newest published build of each game, and the games with none', (t) => {
  const result = run(
    artifacts(t, [
      ['made-up-a', 'old', { controls: [control('speed', 'custom')] }, 100],
      ['made-up-a', 'new', { editorCategories: [], controls: [control('speed', 'slider')] }, 200],
      ['made-up-b', 'only', { editorPanels: [] }, 100],
      ['made-up-c', 'not-finished', {}, undefined],
    ]),
  );
  assert.deepEqual(rows(result), [
    ['game', 'newest build', 'editorCategories', 'custom controls'],
    ['made-up-a', 'new', 'yes', '-'],
    ['made-up-b', 'only', 'no', '-'],
    ['made-up-c', 'no build', '-', '-'],
  ]);
  assert.equal(result.status, 0);
});

test('fails when a newest build has a custom control or a manifest that cannot be read', (t) => {
  const custom = run(
    artifacts(t, [['made-up-a', 'b1', { controls: [control('speed', 'custom'), control('size', 'custom')] }, 100]]),
  );
  assert.deepEqual(rows(custom)[1], ['made-up-a', 'b1', 'no', 'speed, size']);
  assert.equal(custom.status, 1);
  const broken = run(artifacts(t, [['made-up-a', 'b1', '{', 100]]));
  assert.deepEqual(rows(broken)[1], ['made-up-a', 'b1', 'manifest not read', '-']);
  assert.equal(broken.status, 1);
});
