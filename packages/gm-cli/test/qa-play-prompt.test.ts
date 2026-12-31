import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { command } from '../src/commands/qa/play-check.js';
import { tempDir } from './helpers.js';
import { promptBrowser, type PromptGame, type World } from './prompt-game.js';

const { launch } = vi.hoisted(() => ({ launch: vi.fn() }));
/* A busy machine gives the check more time, and here the time left matters. */
vi.mock('../src/qa-play-fetch.js', async (original) => ({
  ...(await original<typeof import('../src/qa-play-fetch.js')>()),
  loadFactor: () => 1,
}));
vi.mock('../src/qa-play-report.js', () => ({ recordPlayCheck: async () => undefined }));
vi.mock('@ogm/gm-verify', async (original) => ({
  ...(await original<typeof import('@ogm/gm-verify')>()),
  acquireSlot: async () => ({ release: () => undefined }),
  launchWebkit: launch,
  pageExceededMemory: async () => false,
  watchReviewCrash: () => ({ crashed: () => false, dispose: () => undefined }),
  sampleReviewMemory: async () => ({ heap: null, images: null }),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Report = {
  verdict: string;
  failures: string[];
  viewports: { path: string[]; observation: { inputChange: number } }[];
};

/** The whole command, as a release runs it, upright and sideways. */
async function playCheck(game: PromptGame, timeout = 170): Promise<Report> {
  const root = tempDir();
  try {
    const env = join(root, 'env');
    mkdirSync(env);
    writeFileSync(
      join(env, 'api.env'),
      'OGM_APP_ORIGIN=https://app.example.test\nOGM_GAMES_ORIGIN=https://games.example.test\nOGM_API_PORT=4300\nOGM_INTERNAL_TOKEN=internal\n',
    );
    writeFileSync(join(env, 'qa.env'), 'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=value\n');
    const manifest = {
      playArea: { tap: '', directToPlay: true },
      inputs: { controls: { gameplay: { layout: 'stick', stick: 'move' } } },
    };
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(url.endsWith('/release-design?rev=17') ? { designRev: 17, doc: {} } : manifest),
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    launch.mockReset().mockImplementation(async () => promptBrowser(game));
    const quiet = () => undefined;
    const ctx = { cwd: root, assetsRoot: null, skillsDir: null, config: {}, json: false, limit: 10, fields: null };
    await command.run(
      { ...ctx, out: quiet, err: quiet, emit: quiet, blobRoot: null, env: { OGM_ENV_DIR: env } } as never,
      ['game', 'build'],
      { out: 'out', timeout, stall: 0, 'release-check': true, 'release-rev': 17 },
    );
    return JSON.parse(readFileSync(join(root, 'out/play-check.json'), 'utf8')) as Report;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const nothing = () => undefined;
const walk = (world: World) => void (world.hero = Math.min(130, world.hero + 6));
/** The hero walks once no prompt is open. */
const walks = (world: World) => (world.prompt === undefined ? walk(world) : undefined);
/** Each press turns a page of the prompt; after the last one a press does `then`. */
const next =
  (pages: number, then: (world: World) => void = nothing) =>
  (world: World) => {
    if (world.prompt === undefined) then(world);
    else world.prompt = world.prompt + 1 < pages ? world.prompt + 1 : undefined;
  };
const strike = (world: World) => void (world.blows += 1);
const DEAD = 'one stick did not change the frame';

/* Each case plays whole games shot by shot: seconds on a busy machine. */
const open = (world: World) => void (world.menu ??= 0);
const shut = (world: World) => void (world.menu = undefined);

describe("qa play-check at a game's own prompt (#3151)", { timeout: 60_000 }, () => {
  it.each<[string, PromptGame['buttons']]>([
    ['"A: FIGHT", then A strikes', { a: next(1, strike) }],
    ['"A: NEXT", then A does nothing', { a: next(1) }],
    ['a story of seven pages', { a: next(7) }],
    ['a prompt that takes only the second button', { a: nothing, b: next(1) }],
    [
      'a game whose first button opens and closes its map',
      { x: (world) => void (world.menu = world.menu === undefined ? 0 : undefined), a: next(1, strike) },
    ],
  ])('presses on before it judges the stick: %s', async (_name, buttons) => {
    const report = await playCheck({ start: { prompt: 0 }, buttons, stick: walks });
    expect(report.failures).toEqual([]);
    expect(report.verdict).toBe('pass');
    expect(report.viewports[0]!.path).toContainEqual(expect.stringMatching(/^press "[ab]" in the game's prompt$/u));
  });

  it('presses nothing in a game whose stick answers at once', async () => {
    const report = await playCheck({ buttons: { a: strike }, stick: walk });
    expect(report.failures).toEqual([]);
    expect(report.viewports[0]!.path).toEqual(['open the game', 'stick right']);
  });

  /** In a menu the stick moves the highlight, over a hero who never walks. */
  const deaf = (world: World) => {
    if (world.menu !== undefined) world.menu = (world.menu + 1) % 5;
  };
  it.each<[string, PromptGame]>([
    ['no button does anything', { buttons: { a: nothing }, stick: nothing }],
    ['A strikes', { buttons: { a: strike }, stick: nothing }],
    ['A closes a prompt first', { start: { prompt: 0 }, buttons: { a: next(1, strike) }, stick: nothing }],
    ['the prompt never answers', { start: { prompt: 0 }, buttons: { a: nothing }, stick: walks }],
    [
      'a button opens and closes a menu, where the stick moves the highlight',
      { buttons: { x: (world) => (world.menu === undefined ? open : shut)(world) }, stick: deaf },
    ],
    ['one button opens such a menu, another closes it', { buttons: { x: open, b: shut }, stick: deaf }],
  ])('still fails a dead stick: %s', async (_name, game) => {
    const report = await playCheck(game);
    expect(report.verdict).toBe('fail');
    expect(report.failures).toEqual([expect.stringContaining(DEAD), expect.stringContaining(DEAD)]);
    expect(report.viewports[0]!.path).toEqual(['open the game', 'stick right']);
  });

  /* A look that runs out of time would turn a dead stick into an inconclusive run. */
  it('presses nothing where no time is left for another try', async () => {
    const pressed = vi.fn(strike);
    const game = { buttons: { a: pressed }, stick: nothing };
    expect((await playCheck(game, 75)).failures[0]).toContain(DEAD);
    expect(pressed).not.toHaveBeenCalled();
    await playCheck(game);
    expect(pressed).toHaveBeenCalled();
  });
});

describe('qa play-check where a hero soon dies (#4988)', { timeout: 60_000 }, () => {
  /* The hero dies 5 s after the fight began, unless he walks: a long look at the idle game finds him dead (#4988). */
  const place = (world: World) => ({ hero: world.prompt === undefined ? { x: world.hero } : null });
  const deadly = (stick: PromptGame['stick']): PromptGame => {
    let idle = 0;
    return {
      start: { prompt: 0, hero: 60 },
      buttons: { a: next(1, strike) },
      state: place,
      time: (world) => void (idle = world.prompt === undefined ? idle + 1 : 0),
      stick: (world, way) => {
        if (world.prompt !== undefined || idle > 50) return;
        const before = world.hero;
        stick(world, way);
        if (world.hero !== before) idle = 0;
      },
    };
  };
  it('judges the stick at once where a hero who stands still dies', async () => {
    const report = await playCheck(deadly((world, way) => void (world.hero += way > 0 ? 7 : -5)));
    expect(report.failures).toEqual([]);
    expect(report.viewports[0]!.path).toContain('stick right and left');
  });
  it.each<[string, PromptGame]>([
    ['the stick is dead', deadly(nothing)],
    ['the stick only ever goes right', deadly((world) => void (world.hero = Math.min(130, world.hero + 1)))],
    [
      'the stick moves the highlight of a menu',
      {
        buttons: { a: (world) => (world.menu === undefined ? open : shut)(world) },
        state: ({ menu }) => ({ menu }),
        stick: (world, way) => void (world.menu = world.menu === undefined ? undefined : way > 0 ? 1 : 0),
      },
    ],
    [
      'a monster walks by itself',
      {
        start: { prompt: 0 },
        buttons: { a: next(1, strike) },
        state: place,
        time: (world) => {
          world.turn = ((world.turn ?? 0) + 1) % 34;
          if (world.prompt === undefined) world.hero += world.turn < 17 ? 6 : -6;
        },
        stick: nothing,
      },
    ],
  ])('does not take for a live stick: %s', async (_name, game) => {
    const report = await playCheck(game);
    expect(report.verdict).not.toBe('pass');
    expect(report.viewports[0]!.path).not.toContain('stick right and left');
  });
});
