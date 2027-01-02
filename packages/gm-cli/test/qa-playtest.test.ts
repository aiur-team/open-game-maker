import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readPlaytestPlan } from '../src/playtest-plan.js';
import { gm, tempDir } from './helpers.js';

const runChild = vi.hoisted(() => vi.fn());
vi.mock('../src/commands/capture/shell.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/commands/capture/shell.js')>()),
  runChild,
}));
vi.mock('../src/commands/run/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/commands/run/index.js')>()),
  niceCapture: () => {},
}));
vi.mock('@ogm/gm-verify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/gm-verify')>()),
  acquireSlot: async () => ({ release: () => {} }),
}));

const roots: string[] = [];
function game(manifest: Record<string, unknown>): string {
  const root = tempDir();
  roots.push(root);
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify(manifest));
  return root;
}

const MODES = [
  { id: 'blobs', label: 'Blobs', tap: 'Play>Endless>Play' },
  { id: 'blocks', label: 'Blocks', tap: 'Play>Endless>Blocks>Play' },
  { id: 'both', label: 'Both', tap: 'Play > Endless > Both > Play' },
];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('gm qa playtest plan', () => {
  /* Kevin's Both-mode defects shipped because only the ticket's mode was ever captured. */
  it('plays every listed mode with --all-modes, each along its own tap path', () => {
    const plan = readPlaytestPlan(game({ modes: MODES, controlBindings: { Space: 'hardDrop' } }), { all: true });
    expect(plan.modes).toEqual([
      { id: 'blobs', taps: ['Play', 'Endless', 'Play'] },
      { id: 'blocks', taps: ['Play', 'Endless', 'Blocks', 'Play'] },
      { id: 'both', taps: ['Play', 'Endless', 'Both', 'Play'] },
    ]);
    expect(plan.keys).toEqual([{ key: 'Space', action: 'hardDrop', drop: true }]);
    expect(plan.notes).toEqual([]);
  });

  it('plays the first mode by default and one named mode with --mode', () => {
    const root = game({ modes: MODES });
    expect(readPlaytestPlan(root, { all: false }).modes.map((mode) => mode.id)).toEqual(['blobs']);
    expect(readPlaytestPlan(root, { all: false, mode: 'both' }).modes.map((mode) => mode.id)).toEqual(['both']);
    expect(() => readPlaytestPlan(root, { all: false, mode: 'duo' })).toThrow(
      'no mode duo; modes: blobs, blocks, both',
    );
  });

  it('falls back to the play-area path and says so for a game that lists no modes', () => {
    const plan = readPlaytestPlan(game({ playArea: { tap: 'Play>Endless' } }), { all: true });
    expect(plan.modes).toEqual([{ id: 'play', taps: ['Play', 'Endless'] }]);
    expect(plan.notes.join('\n')).toContain('lists no modes');
    expect(plan.notes.join('\n')).toContain('no controlBindings');
  });

  /* Goblin Cellar (#3514): no controlBindings, its play set in inputs.controls, and no board to tap. */
  it('plays an action game through its declared stick and buttons, with the board optional', () => {
    const plan = readPlaytestPlan(
      game({
        playArea: { directToPlay: true },
        inputs: {
          actions: { move: 'stick', aim: 'stick', attack: 'button', block: 'button' },
          controls: {
            gameplay: {
              layout: 'two-stick',
              stick: 'move',
              secondStick: 'aim',
              secondStickMode: 'floating',
              secondStickTap: 'attack',
              buttons: [{ action: 'block' }],
            },
          },
        },
      }),
      { all: true },
    );
    expect(plan.keys).toEqual([]);
    expect(plan.controls).toEqual({ stick: 'move', secondStick: 'aim', secondStickTap: 'attack', buttons: ['block'] });
    expect(plan.board).toBe('optional');
    expect(plan.notes.join('\n')).toContain(
      'the bot plays the on-screen controls (move stick, aim stick, attack (tap aim stick), block)',
    );
  });

  it('plans the sideways sizes apart only for a game with other controls there', () => {
    const read = (landscape?: string, low: object = { buttons: [{ action: 'block' }] }) => {
      const gameplay = { stick: 'move', buttons: [{ action: 'attack' }], ...(landscape ? { landscape } : {}) };
      const actions = { move: 'stick', attack: 'button', block: 'button' };
      return readPlaytestPlan(game({ modes: MODES, inputs: { actions, controls: { gameplay, low } } }), { all: true });
    };
    const upright = { stick: 'move', buttons: ['attack'] };
    const plan = read('low');
    expect(plan).toMatchObject({ controls: upright, sideways: { buttons: ['block'] }, board: 'optional' });
    expect(plan.notes.join()).toContain('on a sideways screen the bot plays block');
    expect(read('low', { buttons: [] }).sideways).toBeNull();
    expect(read()).toMatchObject({ controls: upright });
    expect(read()).not.toHaveProperty('sideways');
  });

  it('keeps the board required for a game that binds keys', () => {
    const plan = readPlaytestPlan(game({ modes: MODES, controlBindings: { Space: 'hardDrop' } }), { all: true });
    expect(plan.board).toBe(true);
    expect(plan.controls).toBeUndefined();
  });

  it('rejects a malformed modes list', () => {
    expect(() => readPlaytestPlan(game({ modes: [{ id: 'a', label: 'A', tap: 'Play>>Go' }] }), { all: true })).toThrow(
      'gm.manifest.json',
    );
  });
});

describe('gm qa playtest command', () => {
  it.each([false, true])('passes the hosted enforcement setting (%s) to the capture runner', async (enforce) => {
    const root = game({ modes: MODES });
    const env = join(root, 'env');
    mkdirSync(env);
    writeFileSync(
      join(env, 'api.env'),
      `OGM_GAMES_ORIGIN=https://games.example.test\nOGM_APP_ORIGIN=https://app.example.test\nOGM_ENFORCE_FRAME_ASSET_AUTH=${enforce}\n`,
    );
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=fixture\n');
    runChild.mockImplementationOnce(async (_cwd: string, args: string[]) => {
      expect(JSON.parse(args[2]!)).toMatchObject({
        game: { url: 'https://app.example.test/g/game?build=build', requireAuthenticated: enforce },
      });
      writeFileSync(join(args[1]!, 'playtest.json'), '[]');
      return 0;
    });
    const result = await gm(['qa', 'playtest', root, '--url', 'https://games.example.test/g/game/build/'], {
      cwd: root,
      env: { OGM_ENV_DIR: env },
    });
    expect(result.code, result.err.join('\n')).toBe(0);
  });

  it('refuses a game that is not built', async () => {
    const root = game({ modes: MODES });
    mkdirSync(join(root, 'dist'));
    const result = await gm(['qa', 'playtest', root, '--all-modes']);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('game build is missing index.html');
  });

  it('refuses --all-modes with --mode', async () => {
    const result = await gm(['qa', 'playtest', game({ modes: MODES }), '--all-modes', '--mode', 'both']);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('conflict');
  });
});
