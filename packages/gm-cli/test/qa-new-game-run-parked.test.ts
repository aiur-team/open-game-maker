import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runNewGameQa } from '../src/qa-new-game-run.js';

describe('parked plan cleanup between orientations', () => {
  it('leaves existing QA rows alone and cleans each recorded game before starting the next orientation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'new-game-qa-'));
    try {
      let games = ['g_old'];
      const cleanup = vi.fn(async (id: string, _run: string, ready: () => Promise<void>) => {
        await ready();
        games = games.filter((game) => game !== id);
      });
      const result = await runNewGameQa(
        { out: dir, repo: 'example/games', run: 'run-1' },
        {
          inventory: async () => games,
          cleanup,
          capture: async (created, cleanCaptured) => {
            games.push('g_portrait');
            await created({ id: 'g_portrait', ok: true, status: 201 });
            expect(await cleanCaptured()).toBe(true);
            expect(games).toEqual(['g_old']);
            games.push('g_landscape');
            await created({ id: 'g_landscape', ok: true, status: 201 });
            expect(await cleanCaptured()).toBe(true);
            return [
              { viewport: '390x844', ok: true, failures: [], stills: [], mp4: null },
              { viewport: '844x390', ok: true, failures: [], stills: [], mp4: null },
            ];
          },
        },
      );
      expect(result.ok).toBe(true);
      expect(cleanup.mock.calls.map(([id]) => id)).toEqual(['g_portrait', 'g_landscape']);
      expect(games).toEqual(['g_old']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
