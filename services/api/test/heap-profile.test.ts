import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const runner = resolve(import.meta.dirname, '../scripts/heap-profile.mjs');
const preload = resolve(import.meta.dirname, '../scripts/heap-profile-preload.mjs');
const summary = resolve(import.meta.dirname, '../scripts/heap-profile-summary.mjs');

describe('offline heap replay safety', () => {
  it('rejects an output inside an input before creating it', () => {
    const root = mkdtempSync(join(tmpdir(), 'heap-replay-'));
    try {
      mkdirSync(join(root, 'assets'));
      writeFileSync(join(root, 'database'), 'fixture');
      writeFileSync(join(root, 'archive'), 'fixture');
      expect(() =>
        execFileSync(
          process.execPath,
          [
            runner,
            `--database=${root}/database`,
            `--assets=${root}/assets`,
            `--archive=${root}/archive`,
            '--game=fixture',
            `--output=${root}/assets/output`,
          ],
          { stdio: 'pipe' },
        ),
      ).toThrow(/Output and inputs must not overlap/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Live mode reads production's library in place; a touch would edit the real library.
  it('refuses to touch cards in a live library before creating output', () => {
    const root = mkdtempSync(join(tmpdir(), 'heap-replay-live-'));
    try {
      mkdirSync(join(root, 'assets'));
      writeFileSync(join(root, 'database'), 'fixture');
      writeFileSync(join(root, 'archive'), 'fixture');
      for (const touch of ['--card-touch-minutes=2', '--reload-minutes=3'])
        expect(() =>
          execFileSync(
            process.execPath,
            [
              runner,
              `--database=${root}/database`,
              `--assets=${root}/assets`,
              `--archive=${root}/archive`,
              '--game=fixture',
              '--assets-mode=live',
              touch,
              `--output=${root}/output`,
            ],
            { stdio: 'pipe' },
          ),
        ).toThrow(/--assets-mode=live cannot be combined/);
      expect(existsSync(join(root, 'output'))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('does not start the profiler inside worker threads', () => {
    const root = mkdtempSync(join(tmpdir(), 'heap-replay-worker-'));
    try {
      writeFileSync(join(root, 'replay-config.json'), JSON.stringify({ output: root, sockets: {} }));
      const source = `const { Worker } = require('node:worker_threads'); const fs = require('node:fs'); const w = new Worker("import(" + JSON.stringify(${JSON.stringify(preload)}) + ").catch(() => process.exit(1))", { eval: true }); w.on('exit', (code) => process.exit(code || fs.existsSync('snapshot.sock') ? 1 : 0));`;
      expect(() =>
        execFileSync(process.execPath, ['-e', source], { cwd: root, stdio: 'pipe', timeout: 10000 }),
      ).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 15000);

  it('blocks connections to services outside the replay ports', () => {
    const root = mkdtempSync(join(tmpdir(), 'heap-replay-network-'));
    try {
      writeFileSync(join(root, 'replay-config.json'), JSON.stringify({ sockets: { 45921: 'replay.sock' } }));
      const source = `const net = require('node:net'); try { net.connect({host:'127.0.0.1',port:443}); process.exit(1) } catch (e) { if (!e.message.includes('only permits')) process.exit(2) }`;
      expect(() =>
        execFileSync(process.execPath, ['--import', preload, '-e', source], { cwd: root, stdio: 'pipe' }),
      ).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // A full snapshot of the production heap exhausted host memory and lost even the
  // post-GC heapUsed figure. A capture must record usage and name the allocation
  // sites holding live memory without one.
  it('records post-GC usage and the allocation sites holding live memory', async () => {
    const root = mkdtempSync(join(tmpdir(), 'heap-replay-capture-'));
    const holder = 'retainedByHeapReplayFixture';
    const source = `globalThis.kept = []; function ${holder}() { for (let i = 0; i < 4000; i++) globalThis.kept.push(new Array(1000).fill(i)); } ${holder}(); setInterval(() => {}, 1000);`;
    writeFileSync(join(root, 'replay-config.json'), JSON.stringify({ output: root, sockets: {} }));
    const child = spawn(process.execPath, ['--import', preload, '-e', source], { cwd: root, stdio: 'ignore' });
    try {
      const socket = join(root, 'snapshot.sock');
      for (let i = 0; i < 100 && !existsSync(socket); i++) await new Promise((done) => setTimeout(done, 100));
      // Run the connector in the fixture directory so the socket path stays short on every platform.
      const connector = `require('node:net').connect('snapshot.sock').on('data', chunk => process.stdout.write(chunk));`;
      const reply = execFileSync(process.execPath, ['-e', connector], { cwd: root, encoding: 'utf8', timeout: 20_000 });
      expect(reply).toBe('ok');
      const [row] = readFileSync(join(root, 'measurements.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(row.number).toBe(1);
      expect(row.heapUsed).toBeGreaterThan(30_000_000);
      expect(row.spaces.some((space: { space: string }) => space.space === 'old_space')).toBe(true);
      execFileSync(process.execPath, [summary, join(root, 'heap-1.heapprofile'), join(root, 'retainers-1.json')]);
      const { liveBytes, sites } = JSON.parse(readFileSync(join(root, 'retainers-1.json'), 'utf8'));
      expect(liveBytes).toBeGreaterThan(20_000_000);
      expect(sites[0].stack.join('\n')).toContain(holder);
    } finally {
      child.kill();
      rmSync(root, { recursive: true, force: true });
    }
  }, 30000);
});
