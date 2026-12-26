import { describe, expect, it } from 'vitest';

import { gameApiAnswer } from '../src/qa-play-check.js';
import { earlierSave } from '../src/qa-play-return.js';

const base = { gameId: 'g_1', buildId: 'build_1', title: 'Blobs', doc: { v: 1 } };

describe('qa play-check as a returning player', () => {
  /* Goblin Cellar stood still for everybody who came back after a while; a new player never saw it. */
  it('gives a returning player an old save that holds the run, for the app to take out', () => {
    const manifest = { comeBack: { run: ['play', 'floor'] } };
    const save = earlierSave(manifest, { saveSchemaVersion: 1, data: { play: { tick: 9 }, scores: [3] } });
    expect(save).toBeDefined();
    const answer = (path: string) => gameApiAnswer({ ...base, save, method: 'GET', path }).body;
    expect(answer('/saves')).toMatchObject({
      slots: [{ slotId: 'auto', status: 'ok', savedAt: '2000-01-01T00:00:00.000Z' }],
    });
    expect(answer('/saves/auto')).toEqual(save);
    expect(answer('/saves/slot-1')).toEqual({ error: 'not_found' });
  });

  it('plays as a new player when the game names no run or its save holds none', () => {
    const data = { scores: [3] };
    expect(earlierSave({}, { saveSchemaVersion: 1, data: { play: 1 } })).toBeUndefined();
    expect(earlierSave({ comeBack: { run: ['play'] } }, { saveSchemaVersion: 1, data })).toBeUndefined();
    expect(earlierSave({ comeBack: { run: ['play'] } }, undefined)).toBeUndefined();
  });
});
