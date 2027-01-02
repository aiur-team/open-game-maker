import { describe, expect, it } from 'vitest';

import {
  blindSteps,
  hostTooBusy,
  INPUT_CASE_IDS,
  INPUT_CASES,
  inputVerdict,
  isPlay,
  leftTitle,
  planInputCheck,
  planOn,
  pressCounts,
  type InputResult,
} from '../src/qa/input-check.js';
import { pressAnswer, StateSearch, type PressAnswer } from '../src/qa/play-state.js';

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

describe('a set for a sideways screen', () => {
  it('tries the controls that each way of playing has on its screen', () => {
    const gameplay = { ...good.inputs.controls.gameplay, landscape: 'low' };
    const low = { layout: 'tap', buttons: [button('confirm')] };
    const plan = planInputCheck({ ...good, inputs: { ...good.inputs, controls: { gameplay, low } } });
    expect(plan.problems).toEqual([]);
    const drawn = INPUT_CASES.map((item) => [item.id, planOn(plan, item).sets] as const);
    for (const [id, sets] of drawn) {
      expect(Object.keys(sets), id).toEqual(['gameplay']);
      const sideways = /tablet|mouse/u.test(id);
      expect(sets.gameplay!.layout, id).toBe(sideways ? 'tap' : 'stick');
    }
  });

  it('fails an action that only a sideways screen shows', () => {
    const gameplay = { ...good.inputs.controls.gameplay, landscape: 'low' };
    const low = { layout: 'tap', buttons: [button('run')] };
    const actions = { ...good.inputs.actions, run: 'button' };
    const { problems } = planInputCheck({ ...good, inputs: { actions, controls: { gameplay, low } } });
    expect(problems.join()).toContain('no on-screen control for run');
  });
});

describe('what a manifest has to say', () => {
  it('takes only a control for one that does nothing at a moment, and only controls for the way to another', () => {
    const says = (doesNothing: object) =>
      planInputCheck({ ...good, inputs: { ...good.inputs, doesNothing } }).problems.join('; ');
    expect(says({ confirm: { when: 'nobody is near', then: 'host:move.right > host:confirm' } })).toBe('');
    expect(says({ 'move.up': { when: 'ever' } })).toBe('');
    expect(says({ jump: { when: 'in water' } })).toBe('inputs.doesNothing names no control: jump');
    expect(says({ confirm: { when: 'nobody is near', then: 'host:walk' } })).toContain('names no control: walk');
    /* Without the moment in words nobody can judge it. */
    expect(says({ confirm: { then: 'host:move.right' } })).toContain('inputs: not valid');
    expect(says({ confirm: { when: 'nobody is near', then: 'New Game' } })).toContain('inputs: not valid');
  });

  it('fails a declaration of what a control may change that names no control, or nothing', () => {
    const says = (changes: object) =>
      planInputCheck({ ...good, inputs: { ...good.inputs, changes } }).problems.join('; ');
    expect(says({ 'move.down': ['piece.row'], confirm: ['piece.turn', 'score'] })).toBe('');
    expect(says({ jump: ['hero.y'] })).toBe('inputs.changes names no control: jump');
    expect(says({ move: ['piece'] })).toBe('inputs.changes names no control: move');
    expect(says({ confirm: [] })).toContain('inputs: not valid');
  });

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
    for (const same of ['tap', 'host:menu'])
      expect(planInputCheck({ ...good, inputs: { ...inputs, shortcuts: { newGame: same } } }).problems).toEqual([]);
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

  it('knows a game that takes the mouse itself, as the app does', () => {
    const inputs = (more: object) => ({ ...good, inputs: { ...good.inputs, ...more } });
    const pointer = { position: 'aim', primary: 'confirm', secondary: 'back', drag: 'drag', zoom: 'zoom' };
    const map = { layout: 'tap', kind: 'pointer', buttons: [], pointer };
    expect(planInputCheck(good).ownMouse).toBe(false);
    expect(planInputCheck(inputs({ mouse: 'game' })).ownMouse).toBe(true);
    const actions = { ...good.inputs.actions, aim: 'stick', back: 'button', drag: 'button', zoom: 'axis' };
    expect(planInputCheck(inputs({ actions, controls: { ...good.inputs.controls, map } })).ownMouse).toBe(true);
  });

  it('starts without a pointer by confirming each step, or as declared', () => {
    const plan = planInputCheck({ ...good, start: { tap: 'New Game>type:Ann>host:done', pad: 'down>south' } });
    expect(blindSteps(plan, 'keyboard')).toEqual(['Enter', 'type:Ann', 'Enter']);
    expect(blindSteps(plan, 'controller')).toEqual(['down', 'south']);
  });
});

describe('a state that answers the controls', () => {
  /** A game that runs on by itself; `move` is what a control does. The same run every time. */
  const simulate = (live: (seconds: number, random: () => number) => void, state: () => object) => {
    let seed = 7;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    const after = (seconds: number) => {
      live(seconds, random);
      return { tick: 0, state: structuredClone(state()) };
    };
    return (move: (control: string) => void) => async (control: string) => {
      const idle = [after(0.5), after(0.5), after(0.5), after(0.5)];
      move(control);
      return pressAnswer(idle, after(1.3));
    };
  };
  const controls = ['confirm', 'left', 'right', 'turn', 'drop'];
  /** Of 100 checks with up to four sweeps each, how many find an answer. */
  const found = async (game: () => (control: string) => Promise<PressAnswer>) => {
    let count = 0;
    const press = game();
    for (let run = 0; run < 100; run += 1) {
      const search = new StateSearch<string>();
      for (let sweep = 0; sweep < 4; sweep += 1)
        if (await search.sweep(controls, press)) {
          count += 1;
          break;
        }
    }
    return count;
  };

  /* Characters that each go somewhere else every 8 seconds, and controls that do nothing: when two coincidences were
     enough, half of the runs passed. */
  it.each([1, 5, 20])(
    'is not taken in by %d characters that live by themselves',
    async (count) => {
      const goals = Array.from({ length: count }, () => 0);
      const live = (seconds: number, random: () => number) =>
        goals.forEach((goal, index) => (goals[index] = random() < seconds / 8 ? goal + 1 : goal));
      expect(await found(() => simulate(live, () => ({ goals }))(() => undefined))).toBeLessThan(7);
    },
    60_000,
  );

  /* Real case: a new piece came in the moment of the second press, and a build that plays well failed. The piece runs
     to the wall under a held control, and a new one starts in the middle. */
  it('finds the piece that left and right move, although new ones keep coming', async () => {
    const piece = { column: 3, row: 0, id: 1 };
    const live = (seconds: number) => {
      piece.row += seconds;
      if (piece.row > 9) Object.assign(piece, { column: 3, row: 0, id: piece.id + 1 });
    };
    const move = (control: string) => {
      if (control === 'left') piece.column = 0;
      if (control === 'right') piece.column = 6;
    };
    expect(await found(() => simulate(live, () => piece)(move))).toBeGreaterThan(96);
  }, 60_000);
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
