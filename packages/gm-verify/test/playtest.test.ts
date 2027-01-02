import { describe, expect, it } from 'vitest';

import {
  addOnce,
  botControls,
  controlsAt,
  botKeys,
  controlActions,
  botMoves,
  comparePlaytestBaseline,
  judgeSample,
  type PlaytestSample,
} from '../src/qa/playtest.js';

const BLOBS_BINDINGS = {
  KeyA: 'move.left',
  ArrowLeft: 'move.left',
  ArrowUp: 'rotateCW',
  Space: 'hardDrop',
  ArrowDown: 'softDrop',
  Enter: 'confirm',
  Backspace: 'back',
};

const clean: PlaytestSample = {
  boards: 1,
  selectable: [],
  callout: true,
  invariants: [{ name: 'one piece per cell', ok: true }],
};

describe('playtest bot', () => {
  it('never presses keys that leave the match, and marks drops', () => {
    const keys = botKeys(BLOBS_BINDINGS);
    expect(keys.map((key) => key.key)).not.toContain('Enter');
    expect(keys.map((key) => key.key)).not.toContain('Backspace');
    expect(keys.filter((key) => key.drop).map((key) => key.key)).toEqual(['ArrowDown', 'Space']);
  });

  it('replays the same inputs for the same seed, so a failure can be reproduced', () => {
    const keys = botKeys(BLOBS_BINDINGS);
    expect(botMoves(keys, 7, 40)).toEqual(botMoves(keys, 7, 40));
    expect(botMoves(keys, 7, 40)).not.toEqual(botMoves(keys, 8, 40));
  });

  it('drops a piece every fourth move so the board actually fills', () => {
    const keys = botKeys(BLOBS_BINDINGS);
    const drops = new Set(keys.filter((key) => key.drop).map((key) => key.key));
    const moves = botMoves(keys, 3, 40);
    for (let index = 3; index < moves.length; index += 4) {
      const move = moves[index]!;
      expect(move.kind === 'key' && drops.has(move.key)).toBe(true);
    }
  });

  it('taps inside the board when the game binds no keys', () => {
    const moves = botMoves([], 1, 10);
    for (const move of moves) {
      expect(move.kind).toBe('tap');
      if (move.kind === 'tap') {
        expect(move.x).toBeGreaterThanOrEqual(0);
        expect(move.x).toBeLessThan(1);
      }
    }
  });
});

/* Goblin Cellar's play set (#3514): an action game with a stick and buttons, no key bindings and no board. */
const ACTION_INPUTS = {
  actions: { move: 'stick', attack: 'button', block: 'button', confirm: 'button', potion: 'button' },
  controls: {
    menu: { stick: 'move', buttons: [{ action: 'confirm' }] },
    gameplay: { stick: 'move', buttons: [{ action: 'attack' }, { action: 'block' }] },
  },
};

/* Goblin Cellar on open-games main: attack is a tap on the floating aim stick, not a button. */
const TWO_STICK_INPUTS = {
  actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button', healthPotion: 'button' },
  controls: {
    gameplay: {
      stick: 'move',
      secondStick: 'aim',
      secondStickMode: 'floating',
      secondStickTap: 'attack',
      buttons: [{ action: 'block' }, { action: 'healthPotion' }],
    },
  },
};

describe('playtest bot on on-screen controls', () => {
  it('reads the gameplay set and leaves out buttons that leave the match', () => {
    expect(botControls(ACTION_INPUTS)).toEqual({ stick: 'move', buttons: ['attack', 'block'] });
    expect(
      botControls({
        actions: { move: 'stick', pause: 'button' },
        controls: { play: { stick: 'move', buttons: [{ action: 'pause' }] } },
      }),
    ).toEqual({ stick: 'move', buttons: [] });
    expect(botControls({ actions: {}, controls: {} })).toBeUndefined();
    /* An empty gameplay set must not hide the set that holds the real controls. */
    expect(
      botControls({
        actions: { move: 'stick', attack: 'button' },
        controls: { gameplay: { buttons: [] }, combat: { stick: 'move', buttons: [{ action: 'attack' }] } },
      }),
    ).toEqual({ stick: 'move', buttons: ['attack'] });
    expect(botControls(undefined)).toBeUndefined();
  });

  it('plays at each size what its screen shows', () => {
    const { actions, controls } = ACTION_INPUTS;
    const low = { buttons: [{ action: 'potion' }] };
    const inputs = { actions, controls: { ...controls, low, gameplay: { ...controls.gameplay, landscape: 'low' } } };
    const plan = { controls: botControls(inputs), sideways: botControls(inputs, true) };
    expect(controlsAt(plan, 390, 844)).toEqual({ stick: 'move', buttons: ['attack', 'block'] });
    expect(controlsAt(plan, 844, 390)).toEqual({ buttons: ['potion'] });
    expect(controlsAt({ ...plan, sideways: null }, 844, 390)).toBeUndefined();
    /* A game without other controls sideways plays the same ones everywhere. */
    expect(controlsAt({ controls: plan.controls }, 844, 390)).toBe(plan.controls);
  });

  it('pushes the stick in eight directions and presses a button every third move, the same for the same seed', () => {
    const controls = botControls(ACTION_INPUTS)!;
    const moves = botMoves([], 1, 30, controls);
    expect(moves).toEqual(botMoves([], 1, 30, controls));
    expect(moves).not.toEqual(botMoves([], 2, 30, controls));
    moves.forEach((move, index) => {
      if (index % 3 === 2) expect(move.kind === 'button' && ['attack', 'block'].includes(move.action)).toBe(true);
      else {
        expect(move.kind).toBe('stick');
        if (move.kind === 'stick') {
          expect(move.stick).toBe('move');
          expect(Math.hypot(move.dx, move.dy)).toBeCloseTo(1, 2);
        }
      }
    });
    expect(new Set(moves.filter((move) => move.kind === 'button').map((move) => move.action)).size).toBe(2);
  });

  it('attacks by tapping the aim stick of a two-stick game, and pushes both sticks', () => {
    const controls = botControls(TWO_STICK_INPUTS)!;
    expect(controls).toEqual({
      stick: 'move',
      secondStick: 'aim',
      secondStickTap: 'attack',
      buttons: ['block', 'healthPotion'],
    });
    const moves = botMoves([], 1, 60, controls);
    expect(moves).toContainEqual({ kind: 'stick-tap', stick: 'aim', action: 'attack' });
    const pushed = new Set(moves.flatMap((move) => (move.kind === 'stick' ? [move.stick] : [])));
    expect(pushed).toEqual(new Set(['move', 'aim']));
  });

  it('only taps a floating second stick, the one the host fires taps from', () => {
    const fixed = {
      ...TWO_STICK_INPUTS,
      controls: { gameplay: { ...TWO_STICK_INPUTS.controls.gameplay, secondStickMode: 'fixed' } },
    };
    expect(botControls(fixed)?.secondStickTap).toBeUndefined();
    expect(controlActions(botControls(TWO_STICK_INPUTS)!).map((move) => move.action)).toEqual([
      'attack',
      'block',
      'healthPotion',
    ]);
  });

  it('keeps pressing keys for a game that binds them, even with on-screen controls', () => {
    const keys = botKeys(BLOBS_BINDINGS);
    expect(botMoves(keys, 1, 8, botControls(ACTION_INPUTS)).every((move) => move.kind === 'key')).toBe(true);
  });

  it('checks a board only when the game marks one', () => {
    expect(judgeSample({ ...clean, boards: 0 }, { board: 'optional' })).toEqual({
      failures: [],
      unchecked: ['board: the game marks no [data-gm-play-area]; the bot played its on-screen controls'],
    });
    expect(judgeSample({ ...clean, boards: 2, playArea: 'overlap: HP' }, { board: 'optional' }).failures).toEqual([
      '2 boards on screen, expected one',
      'board: overlap: HP',
    ]);
    expect(judgeSample({ ...clean, boards: 0, callout: false }, { board: 'optional' }).failures).toEqual([
      'no -webkit-touch-callout:none on the page',
    ]);
  });
});

describe('playtest verdict', () => {
  it('compares each candidate outcome with the fixed seed-1 baseline', () => {
    expect(comparePlaytestBaseline({ failures: ['new invariant'] }, { failures: [] })).toEqual({
      seed: 1,
      verdict: 'regressed',
      differences: ['new: new invariant'],
    });
    expect(comparePlaytestBaseline({ failures: [] }, { failures: ['old invariant'] })).toEqual({
      seed: 1,
      verdict: 'improved',
      differences: ['cleared: old invariant'],
    });
    expect(comparePlaytestBaseline({ failures: ['same'] }, { failures: ['same'] })).toEqual({
      seed: 1,
      verdict: 'same',
      differences: [],
    });
    expect(
      comparePlaytestBaseline({ failures: [], metrics: { score: 2 } }, { failures: [], metrics: { score: 8 } }),
    ).toEqual({
      seed: 1,
      verdict: 'regressed',
      differences: ['lower score: 2 vs baseline 8'],
    });
  });

  it('passes a clean sample', () => {
    expect(judgeSample(clean)).toEqual({ failures: [], unchecked: [] });
  });

  /* The defects Kevin found on his phone in Both mode (#866). */
  it('fails a duplicate board, HUD over the board, a colourless piece and selectable HUD text', () => {
    const { failures } = judgeSample({
      boards: 2,
      playArea: 'overlap: SCORE',
      selectable: ['SCORE'],
      callout: false,
      invariants: [
        { name: 'exactly one board', ok: false, detail: '2 boards' },
        { name: 'every piece has a colour', ok: false },
      ],
    });
    expect(failures).toEqual([
      '2 boards on screen, expected one',
      'board: overlap: SCORE',
      'long press selects text: "SCORE"',
      'no -webkit-touch-callout:none on the page',
      'game state: exactly one board (2 boards)',
      'game state: every piece has a colour',
    ]);
  });

  it('fails when no board is on screen during play', () => {
    expect(judgeSample({ ...clean, boards: 0 }).failures).toEqual(['no board on screen']);
  });

  it('reports a game without state checks as unchecked rather than failing it', () => {
    expect(judgeSample({ ...clean, invariants: null })).toEqual({
      failures: [],
      unchecked: ['game state: the game implements no qa.invariants()'],
    });
    expect(judgeSample({ ...clean, invariants: 'absent' }).failures).toEqual([]);
  });

  /* A game with `playArea: false` has no board; failing it for "no board" would block every such game. */
  it('skips the board checks for a game without a play area and says so', () => {
    expect(judgeSample({ ...clean, boards: 0, playArea: 'overlap: SCORE' }, { board: false })).toEqual({
      failures: [],
      unchecked: ['board: the game has no play area (playArea: false)'],
    });
  });

  it('keeps one line per defect seen across many samples', () => {
    const lines: string[] = [];
    addOnce(lines, ['a', 'b']);
    addOnce(lines, ['b', 'c']);
    expect(lines).toEqual(['a', 'b', 'c']);
  });
});
