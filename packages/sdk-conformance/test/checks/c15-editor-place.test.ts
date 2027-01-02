import type { EditorCategory } from '@ogm/contracts/browser';
import { describe, expect, it } from 'vitest';

import { c15EditorPlace } from '../../src/checks/c15-editor-place.js';
import { fakeContext, MANIFEST, type FakeScript } from '../fake-session.js';

const on = (canvas: 'level' | 'arena' | 'scene', item: string): EditorCategory => ({
  ...{ id: canvas, label: canvas, icon: 'bricks', canvas },
  subcategories: [{ id: 'things', label: 'Things', kind: 'assets', items: [{ id: item, label: item }] }],
});
const both = [on('level', 'platform'), on('arena', 'walker')];
const check = (script: FakeScript, editorCategories = both) => {
  const ctx = fakeContext({
    ...script,
    manifest: { capabilities: ['editor.project'], editorCategories, ...script.manifest },
  });
  return c15EditorPlace.run({ ...ctx, editor: true });
};

describe('C15 editor-place', () => {
  it('places, moves and takes back each thing on the level and in the arena', async () => {
    expect(await check({})).toEqual({ status: 'pass', detail: 'platform, walker: placed, moved and undone' });
  });

  it.each<[string, FakeScript, string]>([
    ['cannot be moved', { stuckThing: true }, 'platform: it stayed where it was; walker: it stayed where it was'],
    [
      'is still there after an undo',
      { placementSticks: true },
      'platform: undo left it on the screen; walker: undo left it on the screen',
    ],
    [
      'changes the run of the player',
      { arenaKeepsScore: true, bootScore: 5 },
      'walker: closing the arena left /state/score changed',
    ],
    ['cannot be followed', { lacks: ['track'] }, 'nothing can be placed and followed: the build lacks track'],
  ])('names a thing that %s', async (_, script, detail) => {
    expect(await check(script)).toEqual({ status: 'fail', detail });
  });

  it('takes what a correct game may do', async () => {
    const passes = { status: 'pass' };
    /* An edit view of its own, an arena that counts until it closes, and hooks that know only the level's pieces. */
    expect(await check({ editZoom: 10 })).toMatchObject(passes);
    expect(await check({ arenaCounts: true })).toMatchObject(passes);
    expect(await check({ knowsOnly: 'platform' })).toMatchObject(passes);
  });

  it('puts a thing of a level where the editor would in a game without editor.project', async () => {
    const level = [on('level', 'platform')];
    const frame = { w: 100, h: 100 };
    const game = (w: number): FakeScript => ({
      lacks: ['project'],
      manifest: { capabilities: [], presentation: { ...MANIFEST.presentation, minLogical: { ...frame, w } } },
    });
    expect(await check(game(100), level)).toMatchObject({ status: 'pass' });
    expect(await check(game(900), level)).toMatchObject({ detail: 'platform: it stands beside where it was put' });
  });

  it('judges each thing by itself', async () => {
    const detail = 'platform: it stayed where it was';
    const two = [on('level', 'platform'), { ...on('level', 'start'), id: 'more' }];
    expect(await check({ stuckThing: 'e_conf0' }, two)).toMatchObject({ detail });
  });

  it('checks nothing in a build that does not say what it can do', async () => {
    expect(await check({ olderSdk: true })).toMatchObject({ status: 'unchecked' });
  });

  it('says what it did not look at', async () => {
    expect(await check({}, [on('scene', 'wall')])).toEqual({
      status: 'unchecked',
      detail:
        'the game has no things of its own to place on a level or in the arena; not checked: things on map scenes',
    });
  });
});
