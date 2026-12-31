import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  bootDeadlineFailure,
  changedShare,
  drawnArea,
  expectsHostStick,
  firstTapPath,
  hasTapPath,
  frameStddev,
  gameApiAnswer,
  judgePlay,
  moveKey,
  requiredReplayFailure,
  startsInPlay,
  tapErrorTail,
  tapStateLine,
  updatePlayState,
  type PlayObservation,
  type PlayTraceEntry,
} from '../src/qa-play-check.js';
import { settledBaseline } from '../src/qa-play-motion.js';
import { stateInputChange, type StateSample } from '../src/qa-play-state.js';

const booted: PlayTraceEntry[] = [
  { ms: 900, dir: 'window', t: 'hello', n: 1 },
  { ms: 950, dir: 'in', t: 'ready', n: 1 },
  { ms: 1_200, dir: 'in', t: 'load.progress', n: 12 },
  { ms: 4_000, dir: 'in', t: 'load.frame', n: 1 },
  { ms: 5_000, dir: 'in', t: 'load.done', n: 1 },
];

/** A game that booted, took its tap path and moved its player. */
function played(overrides: Partial<PlayObservation> = {}): PlayObservation {
  return {
    bridgeState: 'ready',
    trace: booted,
    bootMs: 4_100,
    tryAgain: false,
    tapPath: ['Play', 'Continue', 'Start'],
    frameStddev: 18,
    idleChange: 0.001,
    inputChange: 0.22,
    input: 'stick',
    expectsStick: true,
    ...overrides,
  };
}

describe('qa play-check verdict', () => {
  it('requires a matching keyframe when replay verification is requested', () => {
    expect(requiredReplayFailure(undefined, true)).toBe('required replay capture is unavailable');
    expect(requiredReplayFailure({ skipped: 'game did not declare deterministic replay support' }, true)).toBe(
      'required replay was skipped: game did not declare deterministic replay support',
    );
    expect(requiredReplayFailure({ matched: 0, checked: 0 }, true)).toBe('required replay checked no keyframes');
    expect(requiredReplayFailure({ matched: 1, checked: 2 }, true)).toBe('required replay matched 1/2 keyframes');
    expect(requiredReplayFailure({ matched: 1, checked: 1 }, true)).toBeUndefined();
    expect(requiredReplayFailure({ skipped: 'unsupported' }, false)).toBeUndefined();
  });

  it('preserves observed bridge errors if the browser stops answering', () => {
    const observation = played({ bridgeState: 'error', trace: booted });
    expect(updatePlayState(observation, null)).toBe(false);
    expect(observation.bridgeState).toBe('error');
    expect(observation.trace).toEqual(booted);
  });
  it('accepts a late first frame and reports an incomplete boot as inconclusive', () => {
    expect(bootDeadlineFailure('ready', true)).toBeUndefined();
    expect(bootDeadlineFailure('ready', false)).toContain('inconclusive');
    expect(bootDeadlineFailure('error', true)).toContain('inconclusive');
  });
  it('passes a game that reached its first frame, took its tap path and answered one input', () => {
    expect(judgePlay(played())).toEqual({ failures: [], unchecked: [] });
  });

  it('does not claim touch dragging was exercised by a mouse fallback', () => {
    expect(judgePlay(played({ input: 'swipe', mouseSwipe: true })).unchecked).toContain(
      'touch drag was not exercised; the canvas swipe used a mouse',
    );
  });

  /* #1252: the shell dropped `ready` over the manifest's `/a/` logo; the bridge timed out and the shell said Try again. */
  it('fails a game whose bridge never became ready', () => {
    const verdict = judgePlay(
      played({
        bridgeState: 'error',
        trace: [{ ms: 900, dir: 'window', t: 'hello', n: 1 }],
        bootMs: null,
        tryAgain: true,
        frameStddev: null,
        idleChange: null,
        inputChange: null,
        input: null,
      }),
    );
    expect(verdict.failures).toEqual([
      'bridge error',
      'the shell shows Try again',
      'the game never reported load.frame',
    ]);
  });

  /* #1266: the entry module ran twice; the copy the shell talked to never drew, so no first frame ever arrived. */
  it('fails a game that connected but never reported a first frame', () => {
    const verdict = judgePlay(
      played({
        trace: booted.filter((entry) => entry.t !== 'load.frame'),
        bootMs: null,
        frameStddev: null,
        idleChange: null,
        inputChange: null,
        input: null,
      }),
    );
    expect(verdict.failures).toEqual(['the game never reported load.frame']);
  });

  /* #1267: Blobs went quiet compiling shaders, the shell called it a stall and kept Try again over a running game. */
  it('fails a stall the shell never recovered from, and passes one it did', () => {
    const stuck = judgePlay(played({ bridgeState: 'error', tryAgain: true, bootMs: null }));
    expect(stuck.failures).toEqual(['bridge error', 'the shell shows Try again', expect.stringMatching(/in time/u)]);
    expect(judgePlay(played({ bootMs: 52_000 })).failures).toEqual([]);
  });

  it('keeps the reason a tap timed out in the report and its failure line', () => {
    const error = Object.assign(
      new Error(
        [
          'locator.tap: Timeout 30000ms exceeded.',
          'Call log:',
          "  - waiting for frameLocator('.game-frame iframe').getByText('Endless', { exact: true })",
          '    - locator resolved to <span>Endless</span>',
          '  - attempting tap action',
          '    2 x waiting for element to be visible, enabled and stable',
          '      - element is not stable',
          '    - retrying tap action',
          '      - waiting 500ms',
          '  - <div class="veil"></div> intercepts pointer events',
          '  - retrying tap action',
          '    - waiting 500ms',
        ].join('\n'),
      ),
      { name: 'TimeoutError' },
    );
    const tapError = tapErrorTail(error.message);
    expect(tapError).toContain('element is not stable');
    expect(tapError).not.toContain('Timeout 30000ms');
    expect(tapErrorTail(`Call log:\n${'x'.repeat(900)}`)).toHaveLength(600);
    const blocked = {
      tapFailed: 'Endless',
      tapError,
      frameStddev: null,
      idleChange: null,
      inputChange: null,
      input: null,
    };
    expect(judgePlay(played(blocked)).failures).toEqual([
      'could not tap "Endless" (<div class="veil"></div> intercepts pointer events)',
    ]);
  });

  it('names the blocker when a tap times out mid-retry', () => {
    const log = [
      '  - element is not stable',
      '  - retrying tap action',
      '    - waiting 100ms',
      '    - waiting for element to be visible, enabled and stable',
      '    - element is visible, enabled and stable',
      '    - scrolling into view if needed',
      '    - done scrolling',
    ].join('\n');
    expect(tapStateLine(log)).toBe('element is not stable');
    expect(tapStateLine('  - waiting for element to be visible, enabled and stable')).toBe(
      'waiting for element to be visible, enabled and stable',
    );
    expect(tapStateLine(undefined)).toBeUndefined();
  });

  it('fails a frame that stays blank, a tap that never appears, and an input that changes nothing', () => {
    expect(judgePlay(played({ frameStddev: 1.2 })).failures).toEqual([
      'the game frame is blank (luminance spread 1.2)',
    ]);
    expect(
      judgePlay(played({ tapFailed: 'Endless', frameStddev: null, idleChange: null, inputChange: null, input: null }))
        .failures,
    ).toEqual(['could not tap "Endless"']);
    // A falling piece changes the frame without input: the input must change clearly more than waiting does.
    expect(judgePlay(played({ input: 'key', idleChange: 0.03, inputChange: 0.04 })).failures).toEqual([
      'one key did not change the frame (idle 3%, input 4%)',
    ]);
  });

  /* A new requirement degrades gracefully: a game with no stick and no move key gets a reported line, not a failure. */
  it('reports a swipe that moved nothing as unchecked, while a stick or key that moves nothing fails', () => {
    expect(judgePlay(played({ input: 'swipe', expectsStick: false, idleChange: 0, inputChange: 0 }))).toEqual({
      failures: [],
      unchecked: ['no host stick or move key to try, and a swipe changed nothing (idle 0%, input 0%)'],
      unverifiedInput: 'no host stick or move key to try, and a swipe changed nothing (idle 0%, input 0%)',
    });
    expect(judgePlay(played({ input: 'stick', idleChange: 0, inputChange: 0.004 })).failures).toEqual([
      'one stick did not change the frame (idle 0%, input 0%)',
    ]);
    // The host should have drawn this game's stick; falling back to a swipe means the stick is gone, so it fails.
    expect(judgePlay(played({ input: 'swipe', idleChange: 0, inputChange: 0 })).failures).toEqual([
      'one swipe did not change the frame (idle 0%, input 0%)',
    ]);
  });

  // #2131: Blobs' board stands still between drops; one key shifts its two-blob piece a column, 1.9% of the frame.
  it('passes a small move of a nearly still frame, but not one no bigger than the frame moves by itself', () => {
    expect(judgePlay(played({ input: 'key', idleChange: 0.0004, inputChange: 0.0189 })).failures).toEqual([]);
    expect(judgePlay(played({ input: 'key', idleChange: 0.002, inputChange: 0.018 })).failures).toEqual([]);
    expect(judgePlay(played({ input: 'key', idleChange: 0, inputChange: 0.006 })).failures).toEqual([]);
    // Landscape under load: the piece fell while waiting as much as with the key held, so the key proved nothing.
    expect(judgePlay(played({ input: 'key', idleChange: 0.013, inputChange: 0.012 })).failures).toEqual([
      'one key did not change the frame (idle 1%, input 1%)',
    ]);
    expect(judgePlay(played({ input: 'key', idleChange: 0.006, inputChange: 0.019 })).failures).toEqual([
      'one key did not change the frame (idle 1%, input 2%)',
    ]);
    // Dead controls: the window before the key missed the drop that another idle window caught.
    expect(judgePlay(played({ input: 'key', idleChange: 0, idlePeak: 0.012, inputChange: 0.012 })).failures).toEqual([
      'one key did not change the frame (idle 0% (peak 1%), input 1%)',
    ]);
  });

  /*
   * #2143: Blobs in landscape draws a small board beside a large animated knight. The knight changes as much of the
   * frame as one key does, so the frame diff cannot judge the key; the game's state can, since a key moves the piece's
   * column and nothing else does.
   */
  describe('judged by the game state when the frame cannot tell', () => {
    const blobs = (tick: number, row: number, column: number, cells = '000000', next = [1, 2]): StateSample => ({
      tick,
      state: { board: { cells, next, ticks: tick, pair: { pivot: { column, row }, fallTimer: tick % 15 } } },
    });
    /* Idle at 60 ticks a second: the piece falls a row every 15 ticks and lands once, which changes the board. */
    const idle = [
      blobs(0, 10, 3),
      blobs(31, 12, 3),
      blobs(62, 0, 3, '003000', [2, 4]),
      blobs(93, 2, 3, '003000', [2, 4]),
      blobs(120, 4, 3, '003000', [2, 4]),
    ];
    const knight = { input: 'key' as const, idleChange: 0.0072, idlePeak: 0.0084, inputChange: 0.0131 };

    it('passes a key that moved the piece a column', () => {
      const change = stateInputChange(idle, blobs(140, 5, 4, '003000', [2, 4]));
      expect(change).toEqual({ novel: ['board.pair.pivot.column'], idleTicks: 120, inputTicks: 20 });
      expect(judgePlay(played({ ...knight, stateChange: change })).failures).toEqual([]);
    });

    it('fails a dead key while the piece falls and the knight animates', () => {
      const change = stateInputChange(idle, blobs(140, 5, 3, '003000', [2, 4]));
      expect(change?.novel).toEqual([]);
      expect(judgePlay(played({ ...knight, stateChange: change })).failures).toEqual([
        'one key did not change the frame (idle 1% (peak 1%), input 1%; state no new field over 20 ticks, idle 120)',
      ]);
    });

    it('fails a dead key whose window caught a landing the idle samples had seen', () => {
      const change = stateInputChange(idle, blobs(150, 0, 3, '003300', [4, 1]));
      expect(change?.novel).toEqual([]);
      expect(judgePlay(played({ ...knight, stateChange: change })).failures).toHaveLength(1);
    });

    it('does not pass on a new field when idle covered too little of the game to know its own changes', () => {
      const short = stateInputChange(idle.slice(-2), blobs(150, 0, 3, '003300', [4, 1]));
      expect(short).toEqual({ novel: ['board.cells', 'board.next.0', 'board.next.1'], idleTicks: 27, inputTicks: 30 });
      expect(judgePlay(played({ ...knight, stateChange: short })).failures).toHaveLength(1);
    });

    it('does not pass a state change the frame never showed', () => {
      const change = stateInputChange(idle, blobs(140, 5, 4, '003000', [2, 4]));
      expect(judgePlay(played({ ...knight, inputChange: 0.001, stateChange: change })).failures).toHaveLength(1);
    });

    /*
     * #2166: on a phone the board fills the frame, so a piece falling while a dead key is held changes about 2% of it,
     * enough for the small-change rule (4x a quiet idle peak). The state shows the key changed nothing.
     */
    describe('state vetoes a frame-only pass', () => {
      const phone = { input: 'key' as const, idleChange: 0, idlePeak: 0.001, inputChange: 0.019 };

      it('fails a dead key whose window caught the falling piece', () => {
        const change = stateInputChange(idle, blobs(140, 5, 3, '003000', [2, 4]));
        expect(change).toEqual({ novel: [], idleTicks: 120, inputTicks: 20 });
        expect(judgePlay(played({ ...phone, stateChange: change })).failures).toEqual([
          'one key changed the frame but not the game state (idle 0% (peak 0%), input 2%; state no new field over 20 ticks, idle 120)',
        ]);
        expect(judgePlay(played({ ...phone, inputChange: 0.3, stateChange: change })).failures).toHaveLength(1);
      });

      it('still passes the same frame change when the key moved the piece', () => {
        const change = stateInputChange(idle, blobs(140, 5, 4, '003000', [2, 4]));
        expect(judgePlay(played({ ...phone, stateChange: change })).failures).toEqual([]);
      });

      it('keeps the frame verdict when the state is missing or idle covered too little to know', () => {
        expect(judgePlay(played({ ...phone, stateChange: null })).failures).toEqual([]);
        const short = { novel: [], idleTicks: 27, inputTicks: 30 };
        expect(judgePlay(played({ ...phone, stateChange: short })).failures).toEqual([]);
      });
    });

    it('has no state verdict without two idle samples', () => {
      expect(stateInputChange(idle.slice(-1), blobs(140, 5, 4))).toBeNull();
    });
  });

  it('fails a booted game when no input could be tried or the check stopped', () => {
    expect(judgePlay(played({ idleChange: null, inputChange: null, input: null })).failures).toEqual([
      'no input was tried',
    ]);
    expect(judgePlay(played({ stopped: 'over 170 s' })).failures).toEqual(['the check stopped: over 170 s']);
  });

  it('does not blame the game when the check stops before observation', () => {
    expect(
      judgePlay(
        played({ stopped: 'check/host problem: fetch failed', bridgeState: undefined, trace: [], bootMs: null }),
      ).failures,
    ).toEqual(['the check stopped: check/host problem: fetch failed']);
  });

  it('retains observed shell failures when the check also stops', () => {
    expect(
      judgePlay(played({ stopped: 'deadline', bridgeState: 'error', tryAgain: true, trace: [], bootMs: null }))
        .failures,
    ).toEqual(['the check stopped: deadline', 'bridge error', 'the shell shows Try again']);
  });

  it('leaves a game with no tap path unchecked', () => {
    expect(judgePlay(played({ tapPath: [] }))).toEqual({
      failures: [],
      unchecked: ['the manifest names no tap path'],
    });
  });

  it('accepts an explicitly declared direct-to-play path', () => {
    expect(startsInPlay({ playArea: { tap: '', directToPlay: true } })).toBe(true);
    expect(startsInPlay({ playArea: { tap: '' } })).toBe(false);
    expect(startsInPlay({})).toBe(false);
    expect(hasTapPath({ playArea: { directToPlay: true } })).toBe(true);
    expect(hasTapPath({ playArea: { tap: '' } })).toBe(true);
    expect(hasTapPath({ playArea: {} })).toBe(false);
    expect(hasTapPath({ playArea: { tap: '   ' } })).toBe(false);
    expect(hasTapPath({ playArea: { tap: 'Play>>Start' } })).toBe(false);
    expect(judgePlay(played({ tapPath: [], tapPathDeclared: true })).failures).toEqual([]);
    expect(judgePlay(played({ tapPath: [], tapPathDeclared: true, trace: [], bootMs: null })).failures).toContain(
      'the game never reported load.frame',
    );
    expect(judgePlay(played({ tapPath: [], tapPathDeclared: true, frameStddev: 0 })).failures).toContain(
      'the game frame is blank (luminance spread 0.0)',
    );
  });

  it('fails even a moving game when an uncaught browser error was observed', () => {
    expect(judgePlay(played(), ['pageerror: broken module']).failures).toContain('pageerror: broken module');
  });
});

describe('qa play-check manifest', () => {
  it("takes the first mode's tap path, then the play area's", () => {
    expect(firstTapPath({ modes: [{ id: 'first', tap: 'Play > Continue>Start' }], playArea: { tap: 'Play' } })).toEqual(
      ['Play', 'Continue', 'Start'],
    );
    expect(firstTapPath({ playArea: { tap: 'Play>Endless>Play' } })).toEqual(['Play', 'Endless', 'Play']);
    expect(firstTapPath({ playArea: false })).toEqual([]);
  });

  it('selects a requested mode tap path rather than the first mode', () => {
    expect(
      firstTapPath(
        {
          modes: [
            { id: 'endless', tap: 'Play>Endless' },
            { id: 'versus', tap: 'Play>Versus CPU' },
          ],
        },
        'versus',
      ),
    ).toEqual(['Play', 'Versus CPU']);
    expect(firstTapPath({ modes: [{ id: 'endless', tap: 'Play>Endless' }] }, 'missing')).toEqual([]);
  });

  /* Restorebound declares a move stick but draws its own touch controls: no host stick is owed to it. */
  it('expects a host stick only for a move stick the game does not draw itself', () => {
    expect(expectsHostStick({ inputs: { actions: { move: 'stick' } } })).toBe(true);
    expect(expectsHostStick({ inputs: { actions: { confirm: 'button' } } })).toBe(false);
    expect(expectsHostStick({ inputs: { actions: { move: 'stick' }, touch: 'self' } })).toBe(false);
    expect(
      expectsHostStick({
        inputs: {
          touch: 'self',
          actions: { move: 'stick' },
          controls: { gameplay: { layout: 'dpad', stick: 'move' } },
        },
      }),
    ).toBe(false);
    expect(expectsHostStick({ inputs: { actions: { move: 'stick' }, touchGroups: { left: [], right: [] } } })).toBe(
      false,
    );
    expect(
      expectsHostStick({ inputs: { actions: { move: 'stick' }, controls: { gameplay: { layout: 'tap' } } } }),
    ).toBe(false);
    expect(
      expectsHostStick({
        inputs: { actions: { move: 'stick' }, controls: { gameplay: { layout: 'dpad', stick: 'move' } } },
      }),
    ).toBe(true);
  });

  it('presses the key bound to moving right, else any move', () => {
    expect(moveKey({ controlBindings: { KeyA: 'move.left', ArrowRight: 'move.right', Space: 'hardDrop' } })).toBe(
      'ArrowRight',
    );
    expect(moveKey({ controlBindings: { KeyW: 'move.up' } })).toBe('KeyW');
    expect(moveKey({ controlBindings: { Space: 'jump' } })).toBeUndefined();
  });
});

describe('qa play-check game API', () => {
  const base = { gameId: 'g_1', buildId: 'build_1', title: 'Blobs', doc: { v: 1 } };

  it('opens the game at the build under test', () => {
    expect(gameApiAnswer({ ...base, method: 'GET', path: '/branches/main/design' })).toEqual({
      status: 200,
      body: { rev: 1, buildId: 'build_1', doc: { v: 1 } },
    });
    expect(gameApiAnswer({ ...base, method: 'GET', path: '' }).body).toMatchObject({ id: 'g_1', title: 'Blobs' });
    expect(gameApiAnswer({ ...base, method: 'GET', path: '/saves' })).toEqual({ status: 200, body: { slots: [] } });
    expect(gameApiAnswer({ ...base, method: 'GET', path: '/review-rounds' }).status).toBe(404);
  });

  /* The QA account plays someone else's game: a play count or a save must never land on it. */
  it('absorbs every write', () => {
    for (const method of ['POST', 'PUT', 'DELETE'])
      expect(gameApiAnswer({ ...base, method, path: '/saves/auto' })).toEqual({ status: 204 });
  });
});

describe('qa play-check frames', () => {
  const flat = (color: string) =>
    sharp({ create: { width: 64, height: 64, channels: 3, background: color } })
      .png()
      .toBuffer();
  const split = async (left: string, right: string) =>
    sharp(await flat(left))
      .composite([{ input: await flat(right).then((png) => sharp(png).resize(32, 64).toBuffer()), left: 32, top: 0 }])
      .png()
      .toBuffer();

  it('calls a flat frame blank and a drawn one not', async () => {
    expect(await frameStddev(await flat('#2d2a33'))).toBeLessThan(1);
    expect(await frameStddev(await split('#2d2a33', '#f0e6c8'))).toBeGreaterThan(50);
  });

  it('measures how much of the frame changed', async () => {
    const before = await split('#000000', '#000000');
    expect(await changedShare(before, before)).toBe(0);
    expect(await changedShare(before, await split('#000000', '#ffffff'))).toBeCloseTo(0.5, 1);
  });

  /* Goblin Cellar: the loading screen was still up for the first shot and gave way to the dungeon during the wait (#2036). */
  describe('a loading screen that clears during the idle wait', () => {
    it('waits for the game frame before taking the idle baseline', async () => {
      const loading = await split('#000000', '#000000');
      const dungeon = await split('#6b4f3a', '#e8c170');
      const shots = [loading, dungeon, dungeon];
      const baseline = await settledBaseline(
        async () => shots.shift() ?? dungeon,
        async () => undefined,
        [],
      );
      expect(baseline.before).toBe(dungeon);
      expect(baseline.idleChange).toBe(0);
      expect(baseline.settled).toBe(true);
    });
    // #2131: a falling piece moves on its own clock; one quiet window must not make a dead key look like it moved.
    it('keeps the largest idle change over more windows once the frame settled', async () => {
      const top = await split('#6b4f3a', '#e8c170');
      const dropped = await split('#e8c170', '#6b4f3a');
      const shots = [top, top, dropped, dropped];
      const baseline = await settledBaseline(
        async () => shots.shift() ?? dropped,
        async () => undefined,
        [],
        { stillMs: 0 },
      );
      expect(baseline.idleChange).toBe(0);
      expect(baseline.idlePeak).toBeGreaterThan(0.25);
      expect(baseline.idle).toBe(dropped);
      expect(shots).toEqual([]);
    });

    it('reports a frame that never settles as inconclusive, not a movement failure', async () => {
      const frames = [await split('#000000', '#ffffff'), await split('#ffffff', '#000000')];
      let index = 0;
      const baseline = await settledBaseline(
        async () => frames[index++ % 2]!,
        async () => undefined,
        [],
        { tries: 3, stillMs: 0 },
      );
      expect(index).toBe(14); // 4 for the baseline, 10 for the idle burst
      expect(baseline.settled).toBe(false);
      const verdict = judgePlay(
        played({ idleChange: baseline.idleChange, inputChange: baseline.idleChange, unsettled: !baseline.settled }),
      );
      expect(verdict.failures).toEqual([
        'inconclusive: the frame never settled before the input, so movement was not judged (idle 100%, input 100%)',
      ]);
      // Movement measured over an unsettled frame still passes.
      expect(judgePlay(played({ idleChange: 0.3, inputChange: 0.6, unsettled: true })).failures).toEqual([]);
    });
  });

  /* RestoreBound on a 390x844 phone: the game draws a 390x290 band, the rest is black letterbox (#1966). */
  describe('a letterboxed portrait game', () => {
    const band = { top: 277, height: 290 };
    const stick = { left: 40, top: 680, size: 120 };
    const frame = (heroLeft: number, knobLeft: number) =>
      sharp({ create: { width: 390, height: 844, channels: 3, background: '#000000' } })
        .composite([
          // The bedroom: a striped floor, so the band is not flat.
          ...Array.from({ length: 10 }, (_, row) => ({
            input: {
              create: { width: 390, height: 29, channels: 3 as const, background: row % 2 ? '#6b4f3a' : '#7d5f47' },
            },
            left: 0,
            top: band.top + row * 29,
          })),
          {
            input: { create: { width: 48, height: 48, channels: 3 as const, background: '#e8c170' } },
            left: heroLeft,
            top: 400,
          },
          {
            input: { create: { width: stick.size, height: stick.size, channels: 3 as const, background: '#3a3a3a' } },
            left: stick.left,
            top: stick.top,
          },
          {
            input: { create: { width: 40, height: 40, channels: 3 as const, background: '#d0d0d0' } },
            left: knobLeft,
            top: stick.top + 40,
          },
        ])
        .png()
        .toBuffer();
    const exclude = [
      { left: stick.left / 390, top: stick.top / 844, width: stick.size / 390, height: stick.size / 844 },
    ];

    it('finds the band the game draws in, ignoring the stick', async () => {
      const area = await drawnArea(await frame(100, stick.left + 40), exclude);
      // A band edge partly covers one thumbnail cell (844 / 96 px) at each end.
      expect(Math.abs(area.top * 844 - band.top)).toBeLessThanOrEqual(844 / 96);
      expect(Math.abs(area.height * 844 - band.height)).toBeLessThanOrEqual((2 * 844) / 96);
      expect(area.width).toBe(1);
    });

    it('passes a small hero step and still fails an unchanged frame', async () => {
      const idle = await frame(100, stick.left + 40);
      const moved = await frame(132, stick.left + 40);
      const idleChange = await changedShare(idle, idle, exclude);
      // Over the whole viewport the hero's step alone stays under the bar.
      expect(await changedShare(idle, moved)).toBeLessThan(0.02);
      expect(judgePlay(played({ idleChange, inputChange: await changedShare(idle, moved, exclude) })).failures).toEqual(
        [],
      );
      expect(judgePlay(played({ idleChange, inputChange: await changedShare(idle, idle, exclude) })).failures).toEqual([
        'one stick did not change the frame (idle 0%, input 0%)',
      ]);
    });

    it('does not count the stick moving on its own', async () => {
      const idle = await frame(100, stick.left + 40);
      expect(await changedShare(idle, await frame(100, stick.left + 70), exclude)).toBe(0);
    });
  });
});
