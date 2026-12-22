import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

test('a terminated worker releases its lock for the next worker', { timeout: 60_000 }, async () => {
  const lock = join(mkdtempSync(join(tmpdir(), 'standalone-lock-')), 'head.lock');
  const module = new URL('../executor/standalone-receipts.mjs', import.meta.url).href;
  const setup = `import {configureHostTools,locked} from ${JSON.stringify(module)}; configureHostTools(process.cwd());`;
  const holder = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `${setup} await locked(process.argv[1], async () => { console.log('locked'); process.stdin.resume(); await new Promise(r => process.stdin.once('end', r)); });`,
      lock,
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  try {
    const [line] = await once(holder.stdout, 'data');
    assert.match(String(line), /locked/u);
    holder.kill('SIGKILL');
    await once(holder, 'exit');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const retry = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `${setup} await locked(process.argv[1], async () => {});`, lock],
      { encoding: 'utf8', timeout: 30_000 },
    );
    assert.ifError(retry.error);
    assert.equal(retry.status, 0, retry.stderr);
  } finally {
    holder.kill('SIGKILL');
  }
});

test('a worker can wait for a busy lock', { timeout: 60_000 }, async () => {
  const lock = join(mkdtempSync(join(tmpdir(), 'standalone-lock-')), 'ci.lock');
  const module = new URL('../executor/standalone-receipts.mjs', import.meta.url).href;
  const { configureHostTools, locked } = await import(module);
  configureHostTools(mkdtempSync(join(tmpdir(), 'standalone-game-')));
  const order = [];
  let waiting;
  await locked(lock, async () => {
    await assert.rejects(
      locked(lock, async () => {}),
      /is locked/u,
    );
    waiting = locked(lock, async () => order.push('second'), { wait: true });
    await new Promise((resolve) => setTimeout(resolve, 200));
    order.push('first');
  });
  await waiting;
  assert.deepEqual(order, ['first', 'second']);
});
