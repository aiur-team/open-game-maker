import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { loadGame, loadPrevious, writeRunRecord } from '../src/game-source.js';
import { MANIFEST } from './fake-session.js';

const template = fileURLToPath(new URL('../../../templates/game-2d', import.meta.url));

describe('game source', () => {
  it('loads an external game descriptor without importing the upstream source layout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gm-external-source-'));
    const work = join(dir, 'work');
    mkdirSync(work);
    mkdirSync(join(dir, 'src'));
    mkdirSync(join(dir, 'design'));
    writeFileSync(join(dir, 'design/level.json'), JSON.stringify({ entities: { upstreamPlayer: {} } }));
    writeFileSync(join(dir, 'src/game.ts'), 'throw new Error("upstream file is not an SDK module")');
    writeFileSync(
      join(dir, 'gm.manifest.json'),
      JSON.stringify({
        ...MANIFEST,
        id: 'external-fixture',
        capabilities: ['external-game'],
        saves: false,
        palette: { categories: [], items: [] },
        tools: [],
        gizmos: {},
      }),
    );
    const game = await loadGame(dir, work);
    expect(game.manifest.id).toBe('external-fixture');
    expect(game.controls).toEqual([]);
    expect(game.design).toEqual({ schemaVersion: 1, globals: {}, entities: {} });
    expect(game.entityIds).toEqual([]);
    await writeRunRecord(work, game);
    expect((await loadPrevious(work)).entityIds).toEqual([]);
  });

  it('takes a finished folder with manifest.json, saves included, and refuses one of an SDK game', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gm-finished-folder-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...MANIFEST, capabilities: ['external-game'] }));
    const game = await loadGame(dir, dir);
    expect(game).toMatchObject({ finished: true, controls: [], manifest: { id: 'fake', saves: true } });
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(MANIFEST));
    await expect(loadGame(dir, dir)).rejects.toThrow(/external-game/u);
  });

  it('reads controls, design and entity ids from the template module, and records them as a --previous', async () => {
    const work = mkdtempSync(join(tmpdir(), 'gm-sdk-source-'));
    const game = await loadGame(template, work);
    expect(game.manifest.id).toBe('game-2d');
    const controlIds = game.controls.map((control) => control.id);
    expect(controlIds).toEqual(expect.arrayContaining(['player.speed', 'level.width']));
    expect(game.entityIds).toContain('platform_01K8ZTEMP00000000000000003');

    const staleDesign = join(work, 'design', 'removed.json');
    mkdirSync(join(work, 'design'));
    writeFileSync(staleDesign, JSON.stringify({ entities: { removed: {} } }));
    await writeRunRecord(work, game);
    expect(existsSync(staleDesign)).toBe(false);
    const previous = await loadPrevious(work);
    expect(previous).toEqual({
      controlIds,
      entityIds: game.entityIds,
      save: undefined,
    });
  }, 60_000);
});
