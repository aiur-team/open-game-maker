import { describe, expect, it } from 'vitest';

import type { ControlDecl } from '@ogm/contracts/game';

import { c02Controls } from '../../src/checks/c02-controls.js';
import { fakeContext } from '../fake-session.js';

const slot = (id: string, widget: { assetKind: 'animation' | 'music' | 'sfx'; list?: true }): ControlDecl => ({
  id,
  label: id,
  scope: 'global',
  path: `/globals/${id}`,
  widget: { kind: 'asset', ...widget },
  default: widget.list ? [{ id: 't3:game/track' }] : { id: 't3:game/track' },
});

describe('C2 controls-round-trip', () => {
  it('passes when min, max and default all revert byte-equal', async () => {
    const ctx = fakeContext();
    const result = await c02Controls.run(ctx);
    expect(result).toMatchObject({ status: 'pass', detail: '3 control values applied and reverted byte-equal' });
    expect(ctx.sessions.every((session) => session.closed)).toBe(true);
  });

  it('fails a control whose apply mutates unrelated state, naming the control and key', async () => {
    const result = await c02Controls.run(fakeContext({ applyLeaks: true }));
    expect(result).toMatchObject({
      status: 'fail',
      detail: expect.stringMatching(/player\.speed = 1 left \/state\/score/),
    });
  });

  it('empties a sound slot and a sound pool, but not an animation slot', async () => {
    const controls = [
      slot('scene.music', { assetKind: 'music' }),
      slot('floor.music', { assetKind: 'music', list: true }),
      slot('hero.attack', { assetKind: 'animation' }),
    ];
    const result = await c02Controls.run(fakeContext({ controls }));
    expect(result).toMatchObject({ status: 'pass', detail: '5 control values applied and reverted byte-equal' });
  });

  it.each([
    [{ assetKind: 'music' }, 'null'],
    [{ assetKind: 'sfx', list: true }, '[]'],
  ] as const)('fails a game that needs a pick in %o, naming the value', async (widget, value) => {
    const context = fakeContext({ controls: [slot('scene.sound', widget)], refusesEmptySlot: true });
    expect(await c02Controls.run(context)).toMatchObject({
      status: 'fail',
      detail: `control scene.sound = ${value}: design refused`,
    });
  });

  it('sets a colour the game has no place for in its own design', async () => {
    const looks: ControlDecl = {
      id: 'look.things',
      label: 'Colours',
      scope: 'global',
      path: '/globals/look.things',
      widget: { kind: 'looks', kinds: [{ id: 'scout', label: 'Scout', group: 'enemy' }] },
      default: {},
    };
    /* The colour and none: a check that only sets none would pass a game that cannot be recoloured. */
    expect(await c02Controls.run(fakeContext({ controls: [looks] }))).toMatchObject({
      status: 'pass',
      detail: '2 control values applied and reverted byte-equal',
    });
  });

  const number = (id: string, value: number, max: number, below?: ControlDecl['below']): ControlDecl => ({
    ...{ id, label: id, scope: 'global', path: `/globals/${id}`, default: value, ...(below && { below }) },
    widget: { kind: 'slider', min: 1, max, step: 1 },
  });

  it('takes the other value along where two belong together', async () => {
    const controls = [number('rules.low', 3, 7, { control: 'rules.high', by: 1 }), number('rules.high', 5, 9)];
    const result = await c02Controls.run(fakeContext({ controls, refusesCrossing: true }));
    expect(result).toMatchObject({ status: 'pass', detail: '6 control values applied and reverted byte-equal' });
  });

  it('fails a control that says it applies live and starts over, when it checks for the editor', async () => {
    const wrong = fakeContext({ wrongApplies: true });
    expect(await c02Controls.run(wrong)).toMatchObject({ status: 'pass' });
    expect(await c02Controls.run({ ...wrong, editor: true })).toMatchObject({
      status: 'fail',
      detail: 'control player.speed says it applies live, but it restarts the scene',
    });
    const honest = fakeContext({
      wrongApplies: true,
      controls: [{ ...number('rules.size', 2, 4), applies: 'restart' }],
    });
    expect(await c02Controls.run({ ...honest, editor: true })).toMatchObject({ status: 'pass' });
    /* The live one takes along one that restarts, as the editor says it will. */
    const controls = [
      number('rules.low', 3, 7, { control: 'rules.high' }),
      { ...number('rules.high', 3, 9), applies: 'restart' as const },
    ];
    const tied = fakeContext({ wrongApplies: 'rules.high', controls });
    expect(await c02Controls.run({ ...tied, editor: true })).toMatchObject({ status: 'pass' });
  });

  it('is unchecked, not passed, when there are no controls', async () => {
    expect((await c02Controls.run(fakeContext({ controls: [] }))).status).toBe('unchecked');
  });
});
