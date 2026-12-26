import { describe, expect, it } from 'vitest';

import type { PlayObservation } from '../src/qa-play-check.js';
import { classifyPlay } from '../src/qa-play-record.js';
import { earlierSave, earlierSaveAnswer, firstSteps } from '../src/qa-play-return.js';

describe('qa play-check as a returning player', () => {
  /* Goblin Cellar stood still for everybody who came back after a while; a new player never saw it. */
  it('gives a returning player an old save that holds the run, for the app to take out', () => {
    const manifest = { comeBack: { run: ['play', 'floor'] } };
    const save = earlierSave(manifest, { saveSchemaVersion: 1, data: { play: { tick: 9 }, scores: [3] } });
    expect(save).toBeDefined();
    const answer = (path: string) => earlierSaveAnswer(save!, { buildId: 'build_1', method: 'GET', path })?.body;
    expect(answer('/saves')).toMatchObject({
      slots: [{ slotId: 'auto', status: 'ok', savedAt: '2000-01-01T00:00:00.000Z' }],
    });
    expect(answer('/saves/auto')).toEqual(save);
    expect(answer('/saves/slot-1')).toBeUndefined();
  });

  it('plays as a new player when the game names no run or its save holds none', () => {
    const data = { scores: [3] };
    expect(earlierSave({}, { saveSchemaVersion: 1, data: { play: 1 } })).toBeUndefined();
    expect(earlierSave({ comeBack: { run: ['play'] } }, { saveSchemaVersion: 1, data })).toBeUndefined();
    expect(earlierSave({ comeBack: { run: ['play'] } }, undefined)).toBeUndefined();
  });

  /* Two plays of the frozen Goblin Cellar: one on a starved host, one in which the app's own message changed the picture. */
  it('fails a returning player who cannot move, whatever the host and the picture did', () => {
    const play = (steps: string[], stateChange: PlayObservation['stateChange'], inputChange: number) =>
      ({
        bridgeState: 'ready',
        trace: [
          { ms: 1, dir: 'in', t: 'load.frame', n: 1 },
          { ms: 2, dir: 'in', t: 'load.done', n: 1 },
        ],
        bootMs: 16_000,
        tryAgain: false,
        tapPath: [],
        tapPathDeclared: true,
        steps: [...steps, 'open the game', 'stick right'],
        frameStddev: 40,
        idleChange: 0.001,
        inputChange,
        stateChange,
        input: 'stick',
        expectsStick: true,
      }) satisfies PlayObservation;
    const back = firstSteps({ saveSchemaVersion: 1, data: {} });
    const starved = { novel: [], idleTicks: 165, inputTicks: 33 };
    const message = { novel: [], idleTicks: 66, inputTicks: 18 };
    expect(classifyPlay(play(back, starved, 0.003), [], 3).verdict).toBe('fail');
    expect(classifyPlay(play(back, message, 0.075), []).verdict).toBe('fail');
    /* A new player keeps the host's benefit of the doubt, and a returning one who moves passes. */
    expect(classifyPlay(play([], starved, 0.003), [], 3).verdict).toBe('inconclusive-host');
    expect(classifyPlay(play(back, { ...message, novel: ['play.player.x'] }, 0.075), [])).toMatchObject({
      verdict: 'pass',
      failures: [],
    });
    /* Too few ticks for the input to arrive prove nothing. */
    expect(classifyPlay(play(back, { novel: [], idleTicks: 6, inputTicks: 2 }, 0.075), []).verdict).toBe('pass');
  });
});
