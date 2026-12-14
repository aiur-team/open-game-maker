import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { runBoot } from '../src/boot.js';
import { serveStatic } from '../src/server.js';

const SOFTWARE = process.env.GM_VERIFY_SOFTWARE_GL === '1';

/* A game whose title is drawn at once but whose ready signal comes 6 s later, like Blobs on a loaded host. */
function slowReadyGame(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gm-boot-slow-'));
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><canvas id="c" style="position:fixed;inset:0;width:100%;height:100%"></canvas>' +
      '<script src="game.js"></script>',
  );
  writeFileSync(
    join(dir, 'game.js'),
    `const c = document.getElementById('c');
c.width = 64; c.height = 64;
const g = c.getContext('2d');
for (let i = 0; i < 64; i++) { g.fillStyle = 'hsl(' + i * 5 + ',80%,50%)'; g.fillRect(i, 0, 1, 64); }
setTimeout(() => window.dispatchEvent(new Event('gm-frame-ready')), 6000);`,
  );
  return dir;
}

/*
 * A game that signals ready at once but whose next frame presents only after `busyMs` of main-thread work, like a
 * software-rendered 3D scene on a loaded host (Goblin Cellar: 10-14 s per frame); `busyMs` of -1 never presents. The
 * work starts on the frame after the screenshot hides the input's caret, so only the capture waits on it.
 */
function slowFrameGame(busyMs: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'gm-boot-frame-'));
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><canvas id="c" style="position:fixed;inset:0;width:100%;height:100%"></canvas>' +
      '<script src="game.js"></script>',
  );
  writeFileSync(
    join(dir, 'game.js'),
    `const c = document.getElementById('c');
c.width = 64; c.height = 64;
const g = c.getContext('2d');
for (let i = 0; i < 64; i++) { g.fillStyle = 'hsl(' + i * 5 + ',80%,50%)'; g.fillRect(i, 0, 1, 64); }
let busy = false;
const block = () => {
  const start = performance.now();
  while (${busyMs} < 0 || performance.now() - start < ${busyMs}) {}
};
const input = document.createElement('input');
input.style.cssText = 'position:fixed;left:-200px;top:0';
document.body.appendChild(input);
new MutationObserver(() => {
  if (!busy) { busy = true; requestAnimationFrame(block); }
}).observe(input, { attributes: true });
window.dispatchEvent(new Event('gm-frame-ready'));`,
  );
  return dir;
}

describe('runBoot screenshot wait', () => {
  const run = (url: string, readyMs: number) =>
    runBoot({
      url,
      outDir: mkdtempSync(join(tmpdir(), 'gm-boot-out-')),
      viewports: ['phone'],
      software: SOFTWARE,
      runtimeDir: mkdtempSync(join(tmpdir(), 'gm-slots-')),
      readyMs,
    });

  it('passes a frame that takes longer than 30 s to present', async () => {
    const game = await serveStatic(slowFrameGame(32_000), { game: true });
    try {
      expect((await run(game.url, 20_000)).checks).toEqual([{ id: 'boot', ok: true }]);
    } finally {
      await game.close();
    }
  });

  it('fails a page that never presents within twice the ready wait', async () => {
    const game = await serveStatic(slowFrameGame(-1), { game: true });
    const started = Date.now();
    try {
      const result = await run(game.url, 3_000);
      expect(result.ok).toBe(false);
      expect(result.checks[0]?.detail).toMatch(/^phone: no frame presented within 6 s/);
      expect(Date.now() - started).toBeLessThan(20_000);
    } finally {
      await game.close();
    }
  });
});

describe('runBoot ready wait', () => {
  it('fails a slow ready signal past the wait and passes it within a longer one', async () => {
    const game = await serveStatic(slowReadyGame(), { game: true });
    const run = (readyMs: number) =>
      runBoot({
        url: game.url,
        outDir: mkdtempSync(join(tmpdir(), 'gm-boot-out-')),
        viewports: ['phone'],
        software: SOFTWARE,
        runtimeDir: mkdtempSync(join(tmpdir(), 'gm-slots-')),
        readyMs,
      });
    try {
      const short = await run(2_000);
      expect(short.ok).toBe(false);
      expect(short.checks[0]?.detail).toMatch(/^phone: no ready signal within 2 s/);
      expect(await run(20_000)).toMatchObject({ ok: true, checks: [{ id: 'boot', ok: true }] });
    } finally {
      await game.close();
    }
  });
});
