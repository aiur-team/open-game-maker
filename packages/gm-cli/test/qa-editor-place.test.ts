import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { standing } from '../src/qa-editor-drag.js';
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

describe('a drag', () => {
  const steps = ['drag the placed thing', 'Undo puts the dragged thing back', 'drag a card in'];
  const onMap = ['drag the placed piece', 'Undo puts the dragged piece back', 'drag a card in'];

  it.each([
    ['a mouse', false],
    ['a finger', true],
  ])('moves the placed thing and brings a card in with %s, in a fight and on a map', async (_, touch) => {
    for (const [place, wanted] of [
      [arenaCards, steps],
      [mapCards, [...onMap, 'Undo takes the dragged card back']],
    ] as const) {
      const editor = fakeEditor(place, { touch, takes: ({ y }) => y > 100 });
      await walk(editor);
      expect(editor.failed()).toEqual([]);
      expect(editor.passed()).toEqual(expect.arrayContaining([...wanted]));
      expect(editor.stage.fight).toBe(0);
      expect(editor.stage.scenes).toEqual([]);
    }
  });

  it('fails where the thing does not follow, and goes on with the next step', async () => {
    for (const [place, step] of [
      [arenaCards, steps[0]],
      [mapCards, onMap[0]],
    ] as const) {
      const editor = fakeEditor(place, { drags: false });
      await walk(editor);
      expect(editor.failed()).toEqual([`${step}: dragging the placed thing did not move it`]);
      expect(editor.passed()).toContain('drag a card in');
    }
  });

  it('opens the tools that a phone keeps folded (#4433)', async () => {
    const editor = fakeEditor(arenaCards, { touch: true });
    const { stage } = editor;
    let folded = true;
    const select = { click: () => (stage.tool = 'Select') };
    for (const [name, get] of Object.entries({
      '.orb.tools': () => ({ shown: folded, click: () => (folded = false) }),
      Select: () => ({ ...select, shown: !folded, pressed: stage.tool === 'Select' }),
    }))
      Object.defineProperty(stage.extra, name, { enumerable: true, get });
    await walk(editor);
    expect(folded).toBe(false);
    expect(editor.passed()).toEqual(expect.arrayContaining([steps[0], 'lock a placed thing']));
  });

  it('does not take a lock that is saved late for a move (#4433)', async () => {
    const at = (x: number, thing?: object) =>
      standing({
        game: { messages: async () => [] },
        api: { design: async () => ({ doc: { entities: { one: { props: { pose: { x }, thing } } } } }) },
      } as never);
    expect(await at(1, { locked: true })).toBe(await at(1));
    expect(await at(2)).not.toBe(await at(1));
  });

  it('does not move what is locked', async () => {
    const editor = fakeEditor(arenaCards);
    await walk(editor);
    expect(editor.passed()).toContain('lock a placed thing');
    expect(editor.stage.locked).toBe(false);
    const loose = fakeEditor(arenaCards, { locks: false });
    await walk(loose);
    expect(loose.failed()).toEqual(['lock a placed thing: it was dragged away while it was locked']);
  });

  it('fails where a card cannot be dragged in', async () => {
    const editor = fakeEditor(arenaCards, { carries: false });
    await walk(editor);
    expect(editor.failed()).toEqual([
      'drag a card in: the card was let go over the stage and nothing was placed within 20 s',
    ]);
    expect(editor.passed()).toEqual(expect.arrayContaining(steps.slice(0, 2)));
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
