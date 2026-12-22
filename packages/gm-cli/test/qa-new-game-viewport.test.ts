import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newGameViewport } from '../src/qa-new-game-viewport.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('New Game viewport cleanup', () => {
  it('cleans a known game after failed creation and reports cleanup failures', async () => {
    const page = { video: () => ({ path: async () => '/tmp/example.webm' }) };
    const context = { on: vi.fn(), addCookies: vi.fn(), newPage: async () => page, close: vi.fn() };
    const browser = { newContext: async () => context } as never;
    const cleanup = vi.fn(async () => {
      throw new Error('failure details should not leak');
    });
    const out = mkdtempSync(join(tmpdir(), 'qa-'));
    dirs.push(out);
    const result = await newGameViewport(
      browser,
      {
        origin: 'https://example.test',
        cookie: { name: 'test', value: 'test' },
        out,
        viewport: { width: 390, height: 844 },
        verify: vi.fn(),
        cleanup,
      },
      {
        steps: async (_page, _origin, _still, created) => {
          await created({ id: 'g_test', status: 502, ok: false });
          throw new Error('game creation returned 502');
        },
        encode: vi.fn(async (_source, path) => writeFileSync(path, 'QA film')),
      },
    );
    expect(cleanup).toHaveBeenCalledWith({ id: 'g_test', status: 502, ok: false });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain('QA cleanup failed; inspect the run before retrying');
    expect(result.failures.join(' ')).not.toContain('failure details');
    expect(context.close).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    'captures verification stills and publishes only a complete encode (failure: %s)',
    async (fail) => {
      const screenshot = vi.fn();
      const page = { screenshot, video: () => ({ path: async () => '/tmp/example.webm' }) };
      const context = { on: vi.fn(), addCookies: vi.fn(), newPage: async () => page, close: vi.fn() };
      const browser = { newContext: async () => context } as never;
      const out = mkdtempSync(join(tmpdir(), 'qa-'));
      dirs.push(out);
      const finishedAt = Date.now();
      const result = await newGameViewport(
        browser,
        {
          origin: 'https://example.test',
          cookie: { name: 'test', value: 'test' },
          out,
          viewport: { width: 844, height: 390 },
          verify: async (_page, gameId, requestId, at, still, turns) => {
            expect({ gameId, requestId, at }).toEqual({ gameId: 'g_test', requestId: 'j_test', at: finishedAt });
            expect(turns).toEqual(['typed', 'dictated']);
            await still('progress');
            await still('editor');
          },
          cleanup: vi.fn(),
        },
        {
          steps: async () => ({ gameId: 'g_test', requestId: 'j_test', finishedAt, turns: ['typed', 'dictated'] }),
          encode: vi.fn(async (_source, path) => {
            writeFileSync(path, fail ? 'partial encode' : 'QA film');
            if (fail) throw new Error('ffmpeg timed out');
          }),
        },
      );
      expect(result.stills).toEqual([join(out, '844x390-progress.png'), join(out, '844x390-editor.png')]);
      expect(screenshot).toHaveBeenCalledTimes(2);
      expect(result.ok).toBe(!fail);
      const mp4 = join(out, '844x390.mp4');
      if (fail) {
        expect(result.mp4).toBeNull();
        expect(existsSync(mp4)).toBe(false);
      } else {
        expect(result.mp4).toBe(mp4);
        expect(readFileSync(mp4, 'utf8')).toBe('QA film');
      }
    },
  );
});
