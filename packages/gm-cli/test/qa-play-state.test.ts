import { describe, expect, it } from 'vitest';

import { judgePlay, type PlayObservation } from '../src/qa-play-check.js';
import { stateInputChange, type StateSample } from '../src/qa-play-state.js';

/** Six idle samples, then one after the input: the state each sample reports, 40 ticks apart. */
const judged = (state: (sample: number) => unknown, picture: Partial<PlayObservation> = {}) => {
  const samples: StateSample[] = Array.from({ length: 7 }, (_, index) => ({ tick: index * 40, state: state(index) }));
  const stateChange = stateInputChange(samples.slice(0, -1), samples.at(-1)!);
  const observation: PlayObservation = {
    bridgeState: 'ready',
    trace: [{ ms: 1, dir: 'in', t: 'load.frame', n: 1 }],
    bootMs: 1_000,
    tryAgain: false,
    tapPath: ['Start'],
    frameStddev: 40,
    idleChange: 0,
    idlePeak: 0,
    inputChange: 0.006,
    input: 'stick',
    expectsStick: true,
    stateChange,
    ...picture,
  };
  return { stateChange, failures: judgePlay(observation, [], { requireInputEvidence: true }).failures };
};

describe('a game without a readable state (#3727)', () => {
  it.each([
    ['no state', () => null],
    ['nothing at all', () => undefined],
    ['its save as one string', () => 'eyJhIjoxfQ=='],
    ['a save string that changes by itself', (sample: number) => `save ${sample}`],
    ['an empty state', () => ({})],
  ])('is judged by its picture alone when it reports %s', (_what, state) => {
    expect(judged(state)).toEqual({ stateChange: null, failures: [] });
    expect(judged(state, { inputChange: 0.004 }).failures).toEqual([
      'one stick did not change the frame (idle 0%, input 0%)',
    ]);
  });

  it('is still refused when its state lives and the input moved none of it', () => {
    const { stateChange, failures } = judged((sample) => ({ clock: Math.min(sample, 5), player: { x: 4, y: 7 } }));
    expect(stateChange).toEqual({ novel: [], idleTicks: 200, inputTicks: 40 });
    expect(failures).toEqual([expect.stringContaining('one stick changed the frame but not the game state')]);
  });

  /*
   * RestoreBound reports its save as its state, which changes only at a save point. A stick that walks the player and
   * scrolls the whole view changed none of it, and the check failed a game that plays.
   */
  it('is judged by its picture when its state never changed, not even while idle', () => {
    const save = () => ({ scene: 'upstairs', flags: { hp: 40, cookies: 3 } });
    expect(judged(save).stateChange).toEqual({ novel: [], idleTicks: 200, inputTicks: 40, still: true });
    expect(judged(save).failures).toEqual([]);
    expect(judged(save, { inputChange: 0.82 }).failures).toEqual([]);
    expect(judged(save, { inputChange: 0.004 }).failures).toEqual([
      expect.stringContaining('did not change the frame'),
    ]);
  });

  it('still vetoes a big frame change when the state did change while idle', () => {
    const live = (sample: number) => ({ clock: sample === 6 ? 5 : sample, player: { x: 4 } });
    expect(judged(live, { inputChange: 0.82 }).failures).toEqual([
      expect.stringContaining('one stick changed the frame but not the game state'),
    ]);
  });

  it('passes when the input moved a named field', () => {
    const { stateChange, failures } = judged((sample) => ({ player: { x: sample === 6 ? 5 : 4 } }));
    expect(stateChange?.novel).toEqual(['player.x']);
    expect(failures).toEqual([]);
  });
});
