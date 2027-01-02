import type { EditorCategory } from '@ogm/contracts/browser';
import type { GameManifest } from '@ogm/contracts/game';
import { describe, expect, it } from 'vitest';

import { c16EditorSupport } from '../../src/checks/c16-editor-support.js';
import { fakeContext, type FakeScript } from '../fake-session.js';

const canvas = (name: 'level' | 'arena' | 'scene'): EditorCategory => ({
  ...{ id: name, label: name, icon: 'bricks', canvas: name },
  subcategories: [{ id: 'things', label: 'Things', kind: 'assets', items: [{ id: 'thing', label: 'Thing' }] }],
});
const declared: Partial<GameManifest> = {
  editorCategories: [canvas('level'), canvas('arena'), canvas('scene')],
  editor: { test: [{ id: 'test.still', label: 'Still', widget: { kind: 'toggle' }, default: false }] },
};
const check = (script: FakeScript, manifest = declared) =>
  c16EditorSupport.run({ ...fakeContext({ ...script, manifest }), editor: true });

describe('C16 editor-support', () => {
  it('passes a game with a hook for each thing it declares', async () => {
    expect(await check({})).toEqual({
      status: 'pass',
      detail: 'level, arena, scene, test values, rewinds: all there',
    });
  });

  it('names each hook that is missing, and who needs it', async () => {
    expect(await check({ lacks: ['track', 'test'] })).toEqual({
      status: 'fail',
      detail: 'level needs track; arena needs track; test values needs test',
    });
  });

  it('fails a game that says it rewinds and does not', async () => {
    expect(await check({ rewindKeepsScore: true })).toMatchObject({
      status: 'fail',
      detail: 'rewinds: going back left /state/score changed',
    });
    expect(await check({ rewindKeepsScore: true, lacks: ['mark'] })).toMatchObject({ status: 'pass' });
  });

  it('tries other moments when the game refuses one, and says when it refused all', async () => {
    expect(await check({ refusesMarks: 3, rewindKeepsScore: true })).toMatchObject({ status: 'fail' });
    expect(await check({ refusesMarks: 9 })).toMatchObject({
      status: 'pass',
      detail:
        'level, arena, scene, test values: all there; not checked: rewinds, as the game let none of 5 moments be marked',
    });
  });

  it('checks nothing where nothing is declared', async () => {
    expect(await check({ lacks: ['mark'] }, {})).toMatchObject({ status: 'unchecked' });
  });
});
