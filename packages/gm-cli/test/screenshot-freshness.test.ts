import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  captureScreenshots,
  checkLiveScreenshots,
  checkScreenshots,
  hasCurrentCapture,
  readScreenshotInventory,
  screenshotGames,
} from '../src/screenshot-freshness.js';

const sha = 'a'.repeat(40);
const build = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'screenshots-'));
  dirs.push(dir);
  return dir;
}
function ledger(dir: string, entries: unknown[]) {
  const path = join(dir, 'publishes.ndjson');
  writeFileSync(path, entries.map((e) => JSON.stringify(e)).join('\n'));
  return path;
}
const capture = async (dir: string, views: string[]) => {
  for (const view of views) writeFileSync(join(dir, `open-${view}.png`), `image ${view}`);
  return {
    verdict: 'pass',
    viewports: views.map((view) => ({ viewport: view, still: `open-${view}.png`, failures: [] })),
  };
};

describe('published screenshots', () => {
  const next = 'build_01BX5ZZKBKACTAV9WEVGEMMVS0';
  function inventory(dir: string, builds: Record<string, string | null>, extra = {}) {
    writeFileSync(join(dir, 'shot.png'), 'shot');
    const path = join(dir, 'screenshots.json');
    const sha256 = createHash('sha256').update('shot').digest('hex');
    writeFileSync(path, JSON.stringify({ images: { 'shot.png': { sha256, builds, ...extra } } }));
    return path;
  }

  it('flags a shown image once its game publishes again', () => {
    const root = setup();
    const shots = inventory(root, { blobs: build });
    const published = { slug: 'blobs', build_id: build, exit: 0 };
    const failed = { slug: 'blobs', build_id: null, exit: 1 };
    expect(checkScreenshots(shots, ledger(root, [published, failed]))).toEqual([]);
    expect(checkScreenshots(shots, ledger(root, [published, { ...published, build_id: next }]))).toEqual([
      'shot.png: older than the last blobs publish',
    ]);
    const pending = { slug: 'blobs', build_id: next, exit: 75 };
    expect(checkScreenshots(shots, ledger(root, [published, pending]))).not.toEqual([]);
  });

  it('never treats unknown provenance or changed bytes as current', () => {
    const root = setup();
    const log = ledger(root, [{ slug: 'blobs', build_id: build, exit: 0 }]);
    const shots = inventory(root, { blobs: null });
    expect(checkScreenshots(shots, log)).toEqual(['shot.png: no recorded blobs build']);
    expect(checkScreenshots(inventory(root, {}), log)).toEqual(['shot.png: names no game']);
    inventory(root, { blobs: null });
    writeFileSync(join(root, 'shot.png'), 'other');
    expect(checkScreenshots(shots, log)).toContain('shot.png: missing or changed');
  });

  it('checks the serving release even when consecutive releases use the same build', () => {
    const root = setup();
    const shots = inventory(
      root,
      { blobs: build, 'dusk-helm': null },
      {
        buildShas: { blobs: sha },
        releaseIds: { blobs: 'release-1' },
        historical: ['dusk-helm'],
      },
    );
    const serving = (releaseId: string) => new Map([['blobs', { id: build, gitSha: sha, releaseId }]]);
    expect(screenshotGames(readScreenshotInventory(shots))).toEqual(['blobs']);
    expect(checkLiveScreenshots(shots, serving('release-1'))).toEqual([]);
    expect(checkLiveScreenshots(shots, serving('release-2'))).toEqual([
      'shot.png: does not match the serving blobs release',
    ]);
    writeFileSync(join(root, 'shot.png'), 'changed');
    expect(checkLiveScreenshots(shots, serving('release-1'))).toEqual(['shot.png: missing or changed']);
  });

  it('reuses complete private evidence only for the serving build and release', async () => {
    const root = setup();
    const serving = { id: build, gitSha: sha, releaseId: 'release-1' };
    await captureScreenshots(root, 'blobs', build, sha, capture, serving.releaseId);
    expect(hasCurrentCapture(root, 'blobs', serving)).toBe(true);
    expect(hasCurrentCapture(root, 'blobs', { ...serving, releaseId: 'release-2' })).toBe(false);
    const pointer = readFileSync(join(root, 'blobs', 'current'), 'utf8').trim();
    writeFileSync(join(root, 'blobs', pointer, 'open-phone.png'), 'different');
    expect(hasCurrentCapture(root, 'blobs', serving)).toBe(false);
  });

  it('says which view failed and why, without leaking the access URL', async () => {
    const failed = captureScreenshots(setup(), 'blobs', build, sha, async () => ({
      verdict: 'fail',
      viewports: [
        { viewport: 'desktop', still: 'open-desktop.png', failures: ['console error: 403 https://h/g?token=secret'] },
      ],
    }));
    await expect(failed).rejects.toThrow('hosted build capture failed: desktop: console error: 403 <url>');
    await expect(failed).rejects.not.toThrow('secret');
  });

  it('keeps the prior complete capture when a new one fails', async () => {
    const root = setup();
    await captureScreenshots(root, 'blobs', build, sha, capture);
    const pointer = readFileSync(join(root, 'blobs', 'current'), 'utf8');
    await expect(
      captureScreenshots(root, 'blobs', build, sha, async () => ({ verdict: 'fail', viewports: [] })),
    ).rejects.toThrow();
    expect(readFileSync(join(root, 'blobs', 'current'), 'utf8')).toBe(pointer);
    await expect(captureScreenshots(root, '../blobs', build, sha, capture)).rejects.toThrow('invalid game slug');
  });
});
