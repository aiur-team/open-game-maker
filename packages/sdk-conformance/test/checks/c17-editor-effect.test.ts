import type { ControlDecl } from '@ogm/contracts/game';
import { describe, expect, it } from 'vitest';

import { c17EditorEffect } from '../../src/checks/c17-editor-effect.js';
import { fakeContext, fakeGame, SPEED, TARGETING, type FakeScript } from '../fake-session.js';

const controls = [SPEED, TARGETING];
const check = (script: FakeScript, noEffectSeen?: Record<string, string>, only?: string) => {
  const ctx = fakeContext({ controls, ...script });
  return c17EditorEffect.run({
    ...ctx,
    editor: true,
    only,
    game: { ...fakeGame({ controls, ...script }), noEffectSeen },
  });
};
const dead = { deadControl: 'rules.targeting' };
const reason = 'only with three or more players';

describe('C17 editor-effect', () => {
  it('passes a game whose controls all change something', async () => {
    expect(await check({})).toEqual({ status: 'pass', detail: '2 controls change the game' });
  });

  it('names a control that does nothing, also in a game whose picture flickers by itself or that only prints it', async () => {
    const failure = { status: 'fail', detail: 'rules.targeting: no effect seen' };
    expect(await check(dead)).toMatchObject(failure);
    expect(await check({ ...dead, sparks: true })).toMatchObject(failure);
    expect(await check({ printsSettings: true })).toMatchObject(failure);
  });

  it('sees through a printed value of several numbers, and through what a dead value takes along', async () => {
    const span = { kind: 'range', min: 1, max: 9 } as const;
    const range: ControlDecl = {
      ...TARGETING,
      id: 'rules.span',
      path: '/globals/rules.span',
      widget: span,
      default: [2, 4],
    };
    expect(await check({ controls: [range], printsSettings: true })).toMatchObject({
      detail: 'rules.span: no effect seen',
    });
    const number = (id: string, value: number, max: number): ControlDecl => ({
      ...{ id, label: id, scope: 'global', path: `/globals/${id}`, default: value },
      widget: { kind: 'slider', min: 1, max, step: 1 },
    });
    const low = { ...number('rules.low', 3, 8), below: { control: 'rules.high', by: 1 } };
    const tied = { controls: [low, number('rules.high', 5, 9)] };
    expect(await check(tied)).toMatchObject({ status: 'pass' });
    expect(await check({ ...tied, deadControl: 'rules.low' })).toMatchObject({ detail: 'rules.low: no effect seen' });
  });

  it('accepts one that is excused, and shows the reason', async () => {
    expect(await check(dead, { 'rules.targeting': reason })).toEqual({
      status: 'pass',
      detail: `1 controls change the game; excused: rules.targeting: ${reason}`,
    });
  });

  it.each([
    ['without a reason', dead, { 'rules.targeting': ' ' }, 'rules.targeting: excused without a reason'],
    [
      'of a control that works',
      {},
      { 'rules.targeting': reason },
      'rules.targeting: it has an effect, so take it out of design/editor-check.json',
    ],
    ['of no control', {}, { 'rules.old': reason }, 'rules.old: excused, but there is no such control'],
  ])('fails an excuse %s', async (_, script, excuses, detail) => {
    expect(await check(script, excuses)).toEqual({ status: 'fail', detail });
  });

  it('looks in the scenarios for what the normal start does not show', async () => {
    const script = { onlyIn: 'boss' };
    expect(await check(script)).toMatchObject({ status: 'fail' });
    expect(await check({ ...script, scenarios: ['boss'] })).toMatchObject({ status: 'pass' });
  });

  it('says which controls it cannot check instead of passing them', async () => {
    const music: ControlDecl = { ...TARGETING, id: 'sound.music', widget: { kind: 'asset', assetKind: 'music' } };
    const detail = 'not checked, no state or picture shows them: sound.music';
    expect(await check({ controls: [music] })).toEqual({
      status: 'unchecked',
      detail: `0 controls change the game; ${detail}`,
    });
  });

  it('checks one control alone, and refuses one that is not there', async () => {
    expect(await check(dead, undefined, 'player.speed')).toMatchObject({ status: 'pass' });
    expect(await check({}, undefined, 'player.sped')).toMatchObject({ detail: 'the game has no control player.sped' });
  });
});
