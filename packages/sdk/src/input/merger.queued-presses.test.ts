import type { ActionFrame, RigInputMapping } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { InputMerger, type InputBridge } from './merger.js';

/* While an online match waits for another seat, a long wait stops sampling (`InputLead.hasRoom`). Presses made in that
 * time must come out afterwards, one per sample and in the order they were made, never merged into one or lost. */
const mapping: RigInputMapping = {
  keyboard: { KeyA: 'move.left', KeyD: 'move.right', Space: 'drop' },
  touch: 'stick',
  gamepad: { move: 'leftStick' },
  pointerLock: false,
};

function setup() {
  let hostListener: ((frame: ActionFrame) => void) | undefined;
  const bridge: InputBridge = {
    on: (_type, listener) => {
      hostListener = listener;
      return () => (hostListener = undefined);
    },
    send: vi.fn(),
  };
  const canvas = document.createElement('canvas');
  const merger = new InputMerger({ localPlayerIndex: 0, mapping, canvas, bridge, maxLocalPlayers: 2 });
  const tap = (code: string) => {
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code }));
    canvas.dispatchEvent(new KeyboardEvent('keyup', { code }));
  };
  const down = (code: string) => canvas.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const up = (code: string) => canvas.dispatchEvent(new KeyboardEvent('keyup', { code }));
  const host = (frame: ActionFrame) => hostListener?.(frame);
  const samples = (count: number) => Array.from({ length: count }, (_, i) => merger.sample(i + 1)[0]!.actions);
  return { tap, down, up, host, samples, merger };
}

describe('presses made while nothing samples', () => {
  it('gives three taps of one key three presses, each with its release', () => {
    const { tap, samples } = setup();
    tap('KeyA');
    tap('KeyA');
    tap('KeyA');
    const left = { move: { x: -1, y: 0 } };
    expect(samples(6)).toEqual([left, {}, left, {}, left, {}]);
  });

  it('keeps a left and a right tap apart and in order', () => {
    const { tap, samples } = setup();
    tap('KeyA');
    tap('KeyD');
    expect(samples(3)).toEqual([{ move: { x: -1, y: 0 } }, { move: { x: 1, y: 0 } }, {}]);
  });

  it('gives a button pressed again while it waits one press: a hard drop three times into a frozen picture is one', () => {
    const { tap, samples } = setup();
    tap('Space');
    tap('Space');
    tap('Space');
    expect(samples(3)).toEqual([{ drop: true }, {}, {}]);
  });

  it('keeps two quick touch pushes apart and in order', () => {
    const { host, samples } = setup();
    for (const x of [-1, 1]) {
      host({ playerIndex: 0, tick: 0, source: 'touch', actions: { move: { x, y: 0 } } });
      host({ playerIndex: 0, tick: 0, source: 'touch', actions: { move: { x: 0, y: 0 } } });
    }
    expect(samples(3)).toEqual([{ move: { x: -1, y: 0 } }, { move: { x: 1, y: 0 } }, { move: { x: 0, y: 0 } }]);
  });

  it('shows a key let go before it is pressed again, when the last sample saw it held', () => {
    const { down, up, merger } = setup();
    const left = { move: { x: -1, y: 0 } };
    down('KeyA');
    expect(merger.sample(1)[0]!.actions).toEqual(left);
    up('KeyA');
    down('KeyA');
    expect([2, 3].map((tick) => merger.sample(tick)[0]!.actions)).toEqual([{}, left]);
  });

  it('shows a button let go before it is pressed again, when the last sample saw it held', () => {
    const { down, up, merger } = setup();
    down('Space');
    expect(merger.sample(1)[0]!.actions).toEqual({ drop: true });
    up('Space');
    down('Space');
    expect([2, 3].map((tick) => merger.sample(tick)[0]!.actions)).toEqual([{}, { drop: true }]);
  });

  it('keeps a key held again behind its own taps, with a release before it', () => {
    const { tap, down, merger } = setup();
    const left = { move: { x: -1, y: 0 } };
    tap('KeyA');
    tap('KeyA');
    down('KeyA');
    expect([1, 2, 3, 4, 5, 6].map((tick) => merger.sample(tick)[0]!.actions)).toEqual([left, {}, left, {}, left, left]);
  });

  it('keeps a press it showed let go when the key is let go before the next sample', () => {
    const { down, up, merger } = setup();
    const left = { move: { x: -1, y: 0 } };
    down('KeyA');
    expect(merger.sample(1)[0]!.actions).toEqual(left);
    up('KeyA');
    down('KeyA');
    expect(merger.sample(2)[0]!.actions).toEqual({});
    up('KeyA');
    expect([3, 4].map((tick) => merger.sample(tick)[0]!.actions)).toEqual([left, {}]);
  });

  it('keeps a press held behind taps of its key, when it is let go while they play out', () => {
    const { tap, down, up, merger } = setup();
    const left = { move: { x: -1, y: 0 } };
    tap('KeyA');
    tap('KeyA');
    down('KeyA');
    const sampled = [1, 2, 3].map((tick) => merger.sample(tick)[0]!.actions);
    up('KeyA');
    sampled.push(...[4, 5, 6].map((tick) => merger.sample(tick)[0]!.actions));
    expect(sampled).toEqual([left, {}, left, {}, left, {}]);
  });

  it('shows a release between a tap and a fresh press of the same key', () => {
    const { tap, down, merger } = setup();
    const left = { move: { x: -1, y: 0 } };
    tap('KeyA');
    expect(merger.sample(1)[0]!.actions).toEqual(left);
    down('KeyA');
    expect([2, 3].map((tick) => merger.sample(tick)[0]!.actions)).toEqual([{}, left]);
  });
});

describe('a long freeze', () => {
  afterEach(() => vi.restoreAllMocks());
  const left = { move: { x: -1, y: 0 } };

  it('plays only the presses of its last 2.5 s, in order and whole', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { tap, samples } = setup();
    // 20 taps over a 3 s freeze, one every 150 ms: the 16 from 0.6 s on are within its last 2.5 s.
    for (let i = 0; i < 20; i += 1) {
      now = i * 150;
      tap('KeyA');
    }
    now = 3_000;
    const out = samples(40);
    expect(out.filter((actions) => actions.move).length).toBe(16);
    expect(out.slice(0, 3)).toEqual([left, {}, left]);
  });
});

describe('held through a freeze', () => {
  const left = { move: { x: -1, y: 0 } };

  it('keeps a key held through it held, with no gap and no extra press, auto-repeat included', () => {
    const { down, merger } = setup();
    down('KeyA');
    const first = merger.sample(1)[0]!.actions;
    for (let i = 0; i < 5; i += 1)
      merger['keyboard']!['onKeyDown'](new KeyboardEvent('keydown', { code: 'KeyA', repeat: true }));
    expect([first, ...[2, 3, 4].map((tick) => merger.sample(tick)[0]!.actions)]).toEqual([left, left, left, left]);
  });

  it('lets a key released during it go', () => {
    const { down, up, merger } = setup();
    down('KeyA');
    merger.sample(1);
    up('KeyA');
    expect([2, 3].map((tick) => merger.sample(tick)[0]!.actions)).toEqual([{}, {}]);
  });

  it.each(['gamepad', 'touch'] as const)('keeps a %s stick held through it held, with no gap', (source) => {
    const { host, samples } = setup();
    for (let i = 0; i < 6; i += 1) host({ playerIndex: 0, tick: 0, source, actions: { move: { x: -1, y: 0 } } });
    expect(samples(3)).toEqual([left, left, left]);
  });

  it.each(['gamepad', 'touch'] as const)('keeps a %s button held through it held, as one press', (source) => {
    const { host, samples } = setup();
    for (let i = 0; i < 6; i += 1) host({ playerIndex: 0, tick: 0, source, actions: { drop: true } });
    expect(samples(3)).toEqual([{ drop: true }, { drop: true }, { drop: true }]);
  });
});
