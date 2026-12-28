import { describe, expect, it } from 'vitest';

import {
  blindSteps,
  hostTooBusy,
  INPUT_CASE_IDS,
  inputVerdict,
  isPlay,
  leftTitle,
  planInputCheck,
  pressCounts,
  type InputResult,
} from '../src/qa/input-check.js';

const button = (action: string) => ({ action, icon: 'use', label: action, behavior: 'tap' });
const good = {
  start: { tap: 'New Game' },
  controlBindings: { Enter: 'confirm', ArrowRight: 'move.right' },
  inputs: {
    actions: { move: 'stick', confirm: 'button' },
    controls: { gameplay: { layout: 'stick', stick: 'move', buttons: [button('confirm')] } },
  },
};
const passes = (): InputResult[] => INPUT_CASE_IDS.map((id) => ({ id, verdict: 'pass', reason: '' }));

describe('the verdict', () => {
  it('passes only when every way of playing passed', () => {
    expect(inputVerdict(passes())).toBe('pass');
  });

  /* A run that stopped half way, or one that was asked for fewer ways, must never open a release. */
  it.each(INPUT_CASE_IDS)('is no pass without %s', (id) => {
    expect(inputVerdict(passes().filter((result) => result.id !== id))).toBe('inconclusive');
    expect(inputVerdict(passes().map((one) => (one.id === id ? { ...one, verdict: 'fail' } : one)))).toBe('fail');
    expect(inputVerdict(passes().map((one) => (one.id === id ? { ...one, verdict: 'inconclusive' } : one)))).toBe(
      'inconclusive',
    );
  });

  it('does not count one way twice in place of another', () => {
    const [first, , ...rest] = passes();
    expect(inputVerdict([first!, first!, ...rest])).toBe('inconclusive');
  });
});

describe('what a manifest has to say', () => {
  it('accepts a start, controls for every action and keys', () => {
    expect(planInputCheck(good).problems).toEqual([]);
  });

  it('fails a game that does not say how it starts', () => {
    const plan = planInputCheck({ ...good, start: undefined });
    expect(plan.problems.join()).toContain('does not say how the game starts');
    expect(plan.tap).toBeUndefined();
  });

  it('takes the first mode as the start of an older game', () => {
    expect(planInputCheck({ ...good, start: undefined, modes: [{ tap: 'Play>Endless' }] }).tap).toEqual([
      'Play',
      'Endless',
    ]);
  });

  /* The reported game started with the host's button only; its own New game button took no press. */
  it('does not take an on-screen control for the game’s own start button', () => {
    expect(planInputCheck({ ...good, start: { tap: 'host:confirm' } }).problems).toHaveLength(1);
    expect(planInputCheck({ ...good, start: { tap: 'type:Ann>host:done' } }).problems.join()).toContain(
      'never presses',
    );
  });

  it('names each action without an on-screen control', () => {
    const inputs = { ...good.inputs, actions: { ...good.inputs.actions, jump: 'button' } };
    expect(planInputCheck({ ...good, inputs }).problems.join()).toContain('no on-screen control for jump');
    const plan = planInputCheck({ ...good, inputs: { ...inputs, shortcuts: { jump: 'confirm' } } });
    expect([plan.problems, plan.shortcuts]).toEqual([[], [['jump', 'confirm']]]);
  });

  /* A key for something that is also on the picture needs no button: the creator wants few of them. */
  it('takes a tap on the picture for a second way', () => {
    const inputs = { ...good.inputs, actions: { ...good.inputs.actions, newGame: 'button' } };
    expect(planInputCheck({ ...good, inputs: { ...inputs, shortcuts: { newGame: 'tap' } } }).problems).toEqual([]);
  });

  /* Otherwise a game hides the button a finger lacks by calling it a shortcut. */
  it('takes a shortcut only for an action that has an on-screen control', () => {
    const inputs = { ...good.inputs, actions: { ...good.inputs.actions, jump: 'button', hit: 'button' } };
    const shortcuts = { jump: 'hit', hit: 'jump' };
    expect(planInputCheck({ ...good, inputs: { ...inputs, shortcuts } }).problems.join()).toContain('jump, hit');
  });

  it('does not take a game with modes for one without a title', () => {
    const playArea = { directToPlay: true };
    expect(planInputCheck({ ...good, start: undefined, playArea }).problems).toEqual([]);
    const modes = [{ label: 'Endless' }];
    expect(planInputCheck({ ...good, start: undefined, playArea, modes }).problems.join()).toContain('contradicts');
  });

  it('fails a game that draws no on-screen control or binds no key', () => {
    const inputs = { ...good.inputs, controls: { gameplay: { layout: 'tap', buttons: [] } } };
    expect(planInputCheck({ ...good, inputs }).problems.join()).toContain('draws no on-screen control');
    expect(planInputCheck({ ...good, controlBindings: undefined }).problems).toEqual(['controlBindings names no key']);
  });

  it('starts without a pointer by confirming each step, or as declared', () => {
    const plan = planInputCheck({ ...good, start: { tap: 'New Game>type:Ann>host:done', pad: 'down>south' } });
    expect(blindSteps(plan, 'keyboard')).toEqual(['Enter', 'type:Ann', 'Enter']);
    expect(blindSteps(plan, 'controller')).toEqual(['down', 'south']);
  });
});

it('starts no check on a host that is busy, and says so', () => {
  expect(hostTooBusy(17, 12)).toBeUndefined();
  expect(hostTooBusy(47, 12)).toBe('the host is busy: load 47, a check starts below 18');
});

it('knows play by its control set', () => {
  /* A puzzle game has one set for a phone and others for a keyboard and a controller. */
  for (const set of ['gameplay', 'gameplay-hold', 'legacy-gameplay', 'gamepad', 'walk'])
    expect([set, isPlay(set, 'menu')]).toEqual([set, true]);
  /* "Choose your difficulty" after New Game, with the title's own controls. */
  expect(isPlay('menu', 'menu')).toBe(false);
  expect(isPlay('list', 'list')).toBe(false);
  for (const set of ['menu', 'charselect', 'options', 'none'])
    expect([set, isPlay(set, 'title')]).toEqual([set, false]);
  /* A game that never picks a set. */
  expect(isPlay('gameplay', 'gameplay')).toBe(true);
});

it('counts a press only when it changes more than waiting does', () => {
  expect(pressCounts(200, 0)).toBe(true);
  /* A dead stick while an enemy walks by. */
  expect(pressCounts(200, 150)).toBe(false);
  expect(pressCounts(5, 0)).toBe(false);
});

it('tells another screen from a moved highlight', () => {
  const title = [Array.from({ length: 100 }, () => 40)];
  const highlight = title[0]!.map((value, cell) => (cell < 6 ? 200 : value));
  expect(leftTitle(title, [highlight])).toBeCloseTo(0.06);
  expect(leftTitle(title, [title[0]!.map(() => 90)])).toBe(1);
});
