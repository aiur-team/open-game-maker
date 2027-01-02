import type { EditorCategory } from '@ogm/contracts/browser';
import { describe, expect, it } from 'vitest';

import { c15EditorPlace } from '../../src/checks/c15-editor-place.js';
import { fakeContext, type FakeScript } from '../fake-session.js';

const on = (canvas: 'level' | 'arena' | 'scene', item: string): EditorCategory => ({
  ...{ id: canvas, label: canvas, icon: 'bricks', canvas },
  subcategories: [{ id: 'things', label: 'Things', kind: 'assets', items: [{ id: item, label: item }] }],
});
const both = [on('level', 'platform'), on('arena', 'walker')];
const check = (script: FakeScript, editorCategories = both) => {
  const ctx = fakeContext({ ...script, manifest: { editorCategories } });
  return c15EditorPlace.run({ ...ctx, editor: true });
};

describe('C15 editor-place', () => {
  it('places, moves and takes back each thing on the level and in the arena', async () => {
    expect(await check({})).toEqual({ status: 'pass', detail: 'platform, walker: placed, moved and undone' });
  });

  it.each<[string, FakeScript, string]>([
    ['cannot be moved', { stuckThing: true }, 'platform stayed where it was; walker stayed where it was'],
    [
      'is still there after an undo',
      { placementSticks: true },
      'platform: undo left it on the screen; walker: undo left it on the screen',
    ],
    [
      'changes the run of the player',
      { arenaKeepsScore: true, bootScore: 5 },
      'closing the arena left /state/score changed',
    ],
    ['cannot be followed', { lacks: ['track'] }, 'nothing can be placed and followed: the build lacks track'],
  ])('names a thing that %s', async (_, script, detail) => {
    expect(await check(script)).toEqual({ status: 'fail', detail });
  });

  it('says what it did not look at', async () => {
    expect(await check({}, [on('scene', 'wall')])).toEqual({
      status: 'unchecked',
      detail:
        'the game has no things of its own to place on a level or in the arena; not checked: things on map scenes',
    });
  });
});
