import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { walkPlace } from '../src/qa-editor-walk.js';
import { arenaCards, fakeEditor, mapCards, mapScenes } from './qa-editor-fixture.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Walks one place of an editor and says how many seconds it waited. */
async function walk({ run, place }: ReturnType<typeof fakeEditor>): Promise<number> {
  const start = Date.now();
  const walked = walkPlace(run, place, async () => undefined);
  await vi.runAllTimersAsync();
  await walked;
  return (Date.now() - start) / 1000;
}

describe('a card on the running game', () => {
  it('goes where the arena takes it, also away from the middle of the stage', async () => {
    const editor = fakeEditor(arenaCards, { takes: ({ y }) => y > 280 });
    await walk(editor);
    expect(editor.failed()).toEqual([]);
    expect(editor.passed()).toEqual(expect.arrayContaining(['place Floor', 'Play has the placed thing']));
    expect(editor.stage.taps.length).toBeGreaterThan(1);
    expect(editor.stage.fight).toBe(0);
  });

  it('fails when the editor refuses every spot', async () => {
    const editor = fakeEditor(arenaCards, { takes: () => false });
    expect(await walk(editor)).toBeLessThan(30);
    expect(editor.failed()).toEqual([
      'place Floor: nothing was placed: the editor refused all 25 spots that were tried',
    ]);
  });

  it('fails at the first spot when the editor does nothing with the tap', async () => {
    const editor = fakeEditor(arenaCards, { takes: () => false, marks: false });
    expect(await walk(editor)).toBeLessThan(30);
    expect(editor.failed()).toEqual([
      'place Floor: nothing was placed, and the editor did not refuse the spot within 20 s',
    ]);
    expect(editor.stage.taps).toHaveLength(1);
  });
});

describe('a card of a category with map scenes', () => {
  it('goes on a new scene, which is gone afterwards', async () => {
    const editor = fakeEditor(mapCards);
    await walk(editor);
    expect(editor.failed()).toEqual([]);
    expect(editor.passed()).toEqual(expect.arrayContaining(['place Floor and save', 'Play has the placed piece']));
    expect(editor.stage.taps.every(({ onScene }) => onScene)).toBe(true);
    expect(editor.stage.scenes).toEqual([]);
  });

  it('fails when the scene takes no card, and still deletes the scene', async () => {
    const editor = fakeEditor(mapCards, { takes: () => false });
    await walk(editor);
    expect(editor.failed()).toEqual([expect.stringContaining('place Floor and save: nothing was placed')]);
    expect(editor.stage.scenes).toEqual([]);
  });
});

describe('a new scene', () => {
  const play = 'Play opens the new scene in the game';

  it('gets a floor before the game plays it, and is gone afterwards', async () => {
    const editor = fakeEditor(mapScenes);
    await walk(editor);
    expect(editor.failed()).toEqual([]);
    expect(editor.passed()).toEqual(
      expect.arrayContaining(['paint some floor and save', play, 'delete the new scene']),
    );
    expect(editor.stage.scenes).toEqual([]);
  });

  it('fails soon with the reason when the game does not play it', async () => {
    const refusing = fakeEditor(mapScenes, { tries: () => 'no way in' });
    expect(await walk(refusing)).toBeLessThan(30);
    expect(refusing.failed()).toEqual([`${play}: the game refused the scene: no way in`]);
    expect(refusing.stage.scenes).toEqual([]);

    const silent = fakeEditor(mapScenes, { answers: false });
    expect(await walk(silent)).toBeLessThan(30);
    expect(silent.failed()).toEqual([`${play}: the scene did not play: Editor check phone: the game did not answer`]);
    expect(silent.stage.scenes).toEqual([]);
  });

  it('fails when it cannot be drawn or saved, and is still deleted', async () => {
    for (const [fault, reason] of [
      [{ takes: () => false }, 'nothing was placed: the editor refused all'],
      [{ saves: false }, 'the scene was not saved with its floor within 20 s'],
    ] as const) {
      const editor = fakeEditor(mapScenes, fault);
      await walk(editor);
      expect(editor.failed()).toEqual([expect.stringContaining(`paint some floor and save: ${reason}`)]);
      expect(editor.passed()).not.toContain(play);
      expect(editor.stage.scenes).toEqual([]);
    }
  });
});
