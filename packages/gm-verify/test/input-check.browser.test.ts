import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { webkit } from 'playwright';
import { afterAll, expect, it as inTurn } from 'vitest';

import { INPUT_CASES, INPUT_CHECK_RESULT, inputVerdict, type InputResult } from '../src/qa/input-check.js';
import { loadedBridgeFixture } from './bridge-fixture.js';

/** Together (`maxConcurrency`): a check mostly waits and watches. */
const it = inTurn.concurrent;
const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('../../../apps/web/e2e/fixtures/bridge-game/', import.meta.url));
const runner = fileURLToPath(new URL('../dist/app-capture/input-check.js', import.meta.url));

/** CI has no WebKit in this job, so its cases run only where it is installed. */
const hasWebkit = existsSync(webkit.executablePath());
const playable = INPUT_CASES.filter(({ browser }) => browser === 'chromium' || hasWebkit);

/*
 * One small game drawn on a canvas, as an imported engine draws it: a title with New Game, then a hero that walks.
 * - `deaf` is the reported fault: New Game answers only a key, so a finger and a mouse can do nothing.
 * - `hangs` stops answering when it is asked for its button a second time, which is when that is being pressed.
 * - `menu` goes from New Game to a choice, whose highlight moves like a hero.
 * - `covered` shows the controls of play on its title, and its stick takes the taps on New Game.
 * - `thumbs` takes the on-screen controls from a finger only: once it saw a mouse, a held stick does nothing.
 * - `own` says that it plays with the mouse itself: a press in its picture walks.
 * - `own-deaf` says the same and only draws a pointer where the mouse is.
 * - `faint` has a title that looks almost like play, as on a phone where the button covers little of the picture.
 * - `letters`: Confirm asks for a name in the app's own text box, and nothing else answers in play.
 * - `paused`: a key opens the game's pause menu, whose highlight moves, and nothing else answers in play.
 * - `paused-play`: the same, but the game shows the controls of play on its pause menu too.
 * - `prompt`: a turn-based game: Confirm opens "A: NEXT  B: SKIP", turns its pages and goes on. Nothing else answers.
 * - `prompt-deaf`: the same, but the prompt never answers a press. `list`: Confirm opens and closes a list of controls.
 * - `mortal`: the hero dies `ROUND_MS` after the start and the title is back. `mortal-deaf` also ignores its controls.
 * - `resumes`: the round ends after `ROUND_MS` on a screen with another button, and it saves while it is played, so a
 *   reload brings it back in play. `resumes-over` saves at the end, so a reload brings it back on that screen.
 * - `trap`: in play, Confirm opens a screen without the app's buttons, which only its own drawing would close.
 * - `idle-confirm`: Confirm is on the screen and does nothing in play, beside a stick that works. `idle-said` is the same
 *   game, and its manifest says so without another moment in which Confirm works.
 * - `sideways`: Confirm lights the lamp and moves the hero too; its manifest lets it change only the lamp.
 * - `lost` drops the app's copy of a controller press when its own frame reads no controller (the SDK did, until #4193).
 */
type Fault =
  | 'deaf'
  | 'menu'
  | 'covered'
  | 'hangs'
  | 'trap'
  | 'thumbs'
  | 'own'
  | 'own-deaf'
  | 'faint'
  | 'letters'
  | 'paused'
  | 'paused-play'
  | 'prompt'
  | 'prompt-deaf'
  | 'list'
  | 'mortal'
  | 'mortal-deaf'
  | 'lost'
  | 'resumes'
  | 'resumes-over'
  | 'idle-confirm'
  | 'idle-said'
  | 'sideways'
  | undefined;
/**
 * How long a round of `mortal` and `resumes` lasts: under the 15 s of a brief round, as short as the shortest real one
 * we measured (5 s), plus a few seconds. Rounds of 4 s left GitHub's machines one look a round and no time to press.
 */
const ROUND_MS = 8_000;
/** In play these ignore every control but the one their name tells of. */
const DEAF: Fault[] = ['letters', 'paused', 'paused-play', 'prompt', 'prompt-deaf', 'list', 'mortal-deaf'];
/** Confirm has a lamp to light in play where nothing else is said of it. */
const LIT = (fault: Fault) => !DEAF.includes(fault) && !fault?.startsWith('idle');
/** The pages Confirm goes through, one a press, before play goes on. */
const PAGES: Partial<Record<NonNullable<Fault>, string[]>> = {
  prompt: ['A WOLF BLOCKS THE WAY', 'IT HAS NOT SEEN YOU'].map((line) => `${line}|A: NEXT  B: SKIP`),
  'prompt-deaf': ['A WOLF BLOCKS THE WAY|A: FIGHT'],
  list: ['CONTROLS|STICK: WALK|A: USE|B: BACK|X: BAG|Y: MAP'],
};
/** Its own prompt or list, drawn on the canvas in words. */
const pagesScript = (fault: Fault) => `
const pages = ${JSON.stringify((fault && PAGES[fault]) ?? [])};
let shown = -1;
const turn = () => {
  if (shown < 0 || ${fault !== 'prompt-deaf'}) shown = shown + 1 < pages.length ? shown + 1 : -1;
  draw();
};
const drawPage = () => {
  if (shown < 0) return;
  context.fillStyle = '#101830';
  context.fillRect(innerWidth * 0.1, innerHeight * 0.1, innerWidth * 0.8, innerHeight * 0.5);
  context.fillStyle = '#fff';
  context.font = '24px sans-serif';
  pages[shown].split('|').forEach((line, row) =>
    context.fillText(line, innerWidth * 0.15, innerHeight * 0.1 + 40 * (row + 1), innerWidth * 0.7));
};`;
/** What New Game does, and how the round ends. */
const startScript = (fault: Fault) => `
const start = () => { playing = true; controls('${fault === 'menu' ? 'menu' : 'gameplay'}'); draw();
  if (${fault?.startsWith('mortal') ?? false}) setTimeout(() => { playing = false; controls('none'); draw(); }, ROUND_MS);
  if (!${fault?.startsWith('resumes') ?? false}) return;
  over = false;
  save();
  setTimeout(() => { playing = false; over = true; if (${fault === 'resumes-over'}) save(); controls('none'); draw(); }, ROUND_MS);
};`;
/** How it answers for its state. */
const stateScript = (fault: Fault) => `
    /* The check asks for the game's state first. A published game refuses at once; an imported engine never answers and
       is waited for, some 45 s a way. The phone stands for the second. */
    if (t === 'test.renderGameToText' && ${fault === 'sideways'})
      send('test.result', { ok: true, value: { tick: Math.round(performance.now() / 16), state: { hero, lamp } } }, id);
    else if (t === 'test.renderGameToText' && innerWidth > 500) send('test.result', { ok: false, error: 'no state' }, id);`;
const script = (fault: Fault) => `
const ROUND_MS = ${ROUND_MS};
const root = document.getElementById('canvas');
root.textContent = '';
const canvas = root.appendChild(document.createElement('canvas'));
const context = canvas.getContext('2d');
let playing = false;
let mouse = { x: 0, y: 0 };
let [clicked, paused] = [false, false];${pagesScript(fault)}
addEventListener('pointermove', ({ clientX: x, clientY: y }) => { mouse = { x, y }; if (${fault === 'own-deaf'}) draw(); });
addEventListener('pointerdown', ({ pointerType }) => {
  clicked ||= pointerType === 'mouse';
  if (${fault === 'own'} && playing) walk();
});
let hero = 0;
let lamp = false;
let over = false;
const save = () => send('save.write', { saveSchemaVersion: 1, data: { over } });
/* A DOMRect, as getBoundingClientRect and canvas engines give it. */
const area = () => new DOMRect(innerWidth * 0.1, innerHeight * 0.6, innerWidth * 0.3, 60);
const draw = () => {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  context.fillStyle = paused ? '#7a3c3c' : playing || ${fault === 'faint'} ? '#3c7a3c' : '#101830';
  context.fillRect(0, 0, innerWidth, innerHeight);
  context.fillStyle = '#fff';
  const { x, y, width, height } = area();
  if (playing && lamp) context.fillRect(innerWidth * 0.6, innerHeight * 0.15, 90, 90);
  if (playing) context.fillRect(innerWidth * 0.2 + hero, innerHeight * 0.4, 60, 60);
  else if (over) context.fillRect(innerWidth * 0.6, 0, innerWidth * 0.3, 60);
  else context.fillRect(x, y, width, height);
  drawPage();
  if (${fault === 'own-deaf'}) context.fillRect(mouse.x - 40, mouse.y - 40, 80, 80);
};
const controls = (layout) => send('host.controls', { layout });
${startScript(fault)}
const walk = () => { hero = (hero + 90) % 180; draw(); };
/* What Confirm does in play. */
const light = () => { if (${LIT(fault)}) { lamp = !lamp; if (${fault === 'sideways'}) walk(); draw(); } };
let asked = 0;
window.__gmHitAreas = {
  start: () => {
    while (${fault === 'hangs'} && ++asked > 1);
    return playing || over ? null : area();
  },
};
addEventListener('resize', draw);
draw();
const opened = setInterval(() => {
  if (!ready) return;
  clearInterval(opened);
  if (!playing) controls('${fault === 'covered' ? 'gameplay' : 'none'}');
}, 50);
addEventListener('keydown', ({ code }) => {
  if (!playing && !over && code === 'Enter') start();
  else if (playing && code === 'Enter') light();
  else if (${fault?.startsWith('paused') ?? false} && playing && code === 'KeyP') { paused = !paused; controls(paused && ${fault === 'paused'} ? 'menu' : 'gameplay'); draw(); }
  else if (playing && code === 'ArrowRight' && (paused || ${!DEAF.includes(fault)})) walk();
});
${
  fault === 'deaf'
    ? ''
    : `canvas.addEventListener('click', ({ clientX, clientY }) => {
  const { x, y, width, height } = area();
  if (over && clientX >= innerWidth * 0.6 && clientY <= 60) start();
  else if (!playing && !over && clientX >= x && clientX <= x + width && clientY >= y && clientY <= y + height) start();
});`
}
let read = 0;
let held = false;
let confirmed = false;
setInterval(() => {
  for (const { t, payload, id } of fixture.messages.slice(read)) {
    ${stateScript(fault)}
    if (t === 'save.restore') {
      send('save.restored', {}, id);
      over = payload.data.over;
      playing = !over;
      controls(over ? 'none' : 'gameplay');
      draw();
    }
    if (t !== 'input.frame') continue;
    const { actions = {} } = payload;
    if (${fault === 'lost'} && payload.source === 'gamepad' && !navigator.getGamepads?.()[0]) continue;
    const pushed = Math.abs(actions.move?.x ?? 0) > 0.3;
    if (!playing && !over && actions.confirm === true && payload.source !== 'touch') start();
    else if (${fault === 'trap'} && playing && actions.confirm === true) controls('none');
    else if (${fault === 'letters'} && playing && actions.confirm === true && !confirmed)
      send('host.textEntry.open', { kind: 'name', maxLength: 8 });
    else if (pages.length && playing && actions.confirm === true && !confirmed) turn();
    else if (playing && actions.confirm === true && !confirmed) light();
    else if (${!DEAF.includes(fault)} && playing && pushed && !held && !(${fault === 'thumbs'} && clicked)) walk();
    if ('move' in actions) held = pushed;
    if ('confirm' in actions) confirmed = actions.confirm === true;
  }
  read = fixture.messages.length;
}, 30);
`;

const root = mkdtempSync(join(tmpdir(), 'gm-inputs-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function makeGame(name: string, fault: Fault): string {
  const game = join(root, name);
  cpSync(fixture, game, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(game, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  const confirm = { action: 'confirm', icon: 'confirm', label: 'Confirm', behavior: 'tap' };
  writeFileSync(
    join(game, 'manifest.json'),
    JSON.stringify({
      ...manifest,
      start: { tap: 'hit:start' },
      ...(fault?.startsWith('resumes') ? { saves: true } : {}),
      controlBindings: {
        Enter: 'confirm',
        ArrowRight: 'move.right',
        ...(fault?.startsWith('paused') ? { KeyP: 'look' } : {}),
      },
      inputs: {
        ...(fault?.startsWith('own') ? { mouse: 'game' } : {}),
        actions: { move: 'stick', confirm: 'button' },
        /* The hero walks to and fro: up and down are nothing here, nor is the stick in a game of pages. */
        doesNothing: {
          ...Object.fromEntries(
            [...(fault === 'prompt' ? ['left', 'right'] : []), 'up', 'down'].map((way) => [
              `move.${way}`,
              { when: 'the hero walks to and fro' },
            ]),
          ),
          ...(fault === 'idle-said' ? { confirm: { when: 'nobody is near' } } : {}),
        },
        ...(fault === 'sideways' ? { changes: { confirm: ['lamp'], 'move.right': ['hero'] } } : {}),
        controls: { gameplay: { layout: 'stick', stick: 'move', buttons: [confirm] } },
      },
    }),
  );
  const html = readFileSync(join(game, 'index.html'), 'utf8');
  /* The app gives a save only to a game that holds its start for one, as the SDK does. */
  const source = html
    .match(/<script type="module">([\s\S]*?)<\/script>/)![1]!
    .replace('screenTracking: true,', '$& startupHold: true,');
  writeFileSync(join(game, 'fixture.js'), `${loadedBridgeFixture(source)}\n${script(fault)}`);
  writeFileSync(
    join(game, 'index.html'),
    html.replace(/<script type="module">[\s\S]*?<\/script>/, '<script type="module" src="fixture.js"></script>'),
  );
  return game;
}

// eslint-disable-next-line no-restricted-properties -- browser test harness reads its own GL switch
const software = process.env.GM_VERIFY_SOFTWARE_GL === '1';

async function check(name: string, fault?: Fault, only?: string[], caseMs?: number): Promise<InputResult[]> {
  const out = join(root, `${name}-out`);
  await exec(process.execPath, [
    runner,
    out,
    JSON.stringify({ dist: makeGame(name, fault), software, only, reachMs: 10_000, caseMs }),
  ]);
  return JSON.parse(readFileSync(join(out, INPUT_CHECK_RESULT), 'utf8')) as InputResult[];
}

it('passes a game that starts and plays every way', async () => {
  const results = await check('good');
  const played = results.filter(({ verdict }) => verdict === 'pass').map(({ id }) => id);
  expect(played).toEqual(['declared', ...playable.map(({ id }) => id)]);
  /* A browser that is not there leaves its cases open: never a fail of the game, and never a pass. */
  expect(inputVerdict(results)).toBe(hasWebkit ? 'pass' : 'inconclusive');
}, 1_500_000);

/* The game that was released: its author tried a mouse and keys in its own page and every one of those tests passed. */
it('fails a game whose New Game button takes no tap and no click', async () => {
  const ways = [...(hasWebkit ? ['touch-tablet-webkit'] : []), 'touch-phone-chromium', 'mouse'];
  const results = await check('deaf', 'deaf', ways);
  const verdict = Object.fromEntries(results.map(({ id, verdict }) => [id, verdict]));
  expect(ways.map((id) => verdict[id])).toEqual(ways.map(() => 'fail'));
  expect(inputVerdict(results)).toBe('fail');
}, 1_500_000);

/* Whoever has a mouse can hold the on-screen stick with it, and one that starts the game may still do nothing there. */
it.each<[Fault, InputResult['verdict'], string]>([
  ['thumbs', 'fail', '"move.right", "move.left" did nothing'],
  ['own', 'pass', 'of the picture changed the game'],
  ['own-deaf', 'fail', 'presses changed nothing'],
])(
  'holds the mouse in play: a game with the fault "%s" is a %s',
  async (fault, verdict, reason) => {
    const results = await check(`mouse-${fault}`, fault, ['mouse']);
    expect(results.at(-1)).toMatchObject({ verdict, reason: expect.stringContaining(reason) });
  },
  600_000,
);

/* Each was judged the other way round: by chance, for letters in the app, for a menu, or for a hero who was gone. */
it.each<[Fault, string, InputResult['verdict'], string]>([
  ['faint', 'touch-tablet-chromium', 'pass', 'changed the game'],
  ['faint', 'touch-phone-chromium', 'pass', 'changed the game'],
  ['letters', 'controller', 'fail', '"move.right (leftStick)", "move.left (leftStick)" did nothing'],
  ['paused', 'keyboard', 'fail', '"confirm (Enter)", "move.right (ArrowRight)" did nothing'],
  ['paused-play', 'keyboard', 'fail', '"confirm (Enter)", "move.right (ArrowRight)" did nothing'],
  ['prompt', 'touch-phone-chromium', 'pass', 'changed the game: confirm'],
  ['prompt', 'mouse', 'pass', 'changed the game: confirm'],
  ['prompt', 'controller-top', 'pass', 'changed the game: confirm (south)'],
  ['prompt-deaf', 'mouse', 'fail', '"move.right", "move.left" did nothing'],
  ['list', 'mouse', 'fail', '"move.right", "move.left" did nothing'],
  /* One dead button beside controls that work once passed (#4896). */
  ['idle-confirm', 'touch-phone-chromium', 'fail', '"confirm" did nothing'],
  ['idle-confirm', 'controller', 'fail', '"confirm (south)" did nothing'],
  ['idle-said', 'mouse', 'fail', 'no other moment proves it'],
  /* Enter started the game: that is the other moment. */
  ['idle-said', 'keyboard', 'pass', '"confirm (Enter)" does nothing when nobody is near'],
  ['sideways', 'keyboard', 'fail', '"confirm (Enter)" also changed hero from '],
  ['mortal', 'touch-tablet-chromium', 'pass', 'changed the game'],
  /* It reports no hero, and good games with rounds this short end the same way: held back, but not blamed. */
  ['mortal-deaf', 'keyboard', 'inconclusive', 'a person has to look: its rounds are too short to tell'],
  ['mortal-deaf', 'touch-tablet-chromium', 'inconclusive', 'a person has to look: its rounds are too short to tell'],
])(
  'counts only real play: the game "%s" with %s is a %s',
  async (fault, way, verdict, reason) => {
    const results = await check(`${fault}-${way}`, fault, [way]);
    expect(results.at(-1)).toMatchObject({ verdict, reason: expect.stringContaining(reason) });
  },
  /* A case may take 300 s, and 600 s more when that leaves it open. */
  1_200_000,
);

/* The app opens a reloaded game where it was, so the start button never came for the next round. */
it.each<[Fault]>([['resumes'], ['resumes-over']])(
  'plays the next round of a game that does not come back on its title: "%s"',
  async (fault) => {
    const results = await check(fault!, fault, ['touch-tablet-chromium']);
    expect(results.at(-1)).toMatchObject({ verdict: 'pass', reason: expect.stringContaining('changed the game') });
  },
  1_200_000,
);

/* One case ran for ten minutes, and said nothing of what it had been doing. */
it('ends a case that takes too long, plays it once more with twice the time and says what it was doing', async () => {
  const started = Date.now();
  const results = await check('late', 'mortal-deaf', ['touch-tablet-chromium'], 45_000);
  expect(results.at(-1)).toMatchObject({
    verdict: 'inconclusive',
    reason: expect.stringMatching(
      /not done after 90 s, while (?:trying|proving|starting|watching|looking).*; [\d.]+ frames a second, .*rounds begun/u,
    ),
  });
  expect(existsSync(join(root, 'late-out', 'touch-tablet-chromium-late.png'))).toBe(true);
  /* 45 s of play and at most as much out of it, then 90 s of each. */
  expect(Date.now() - started).toBeLessThan(280_000);
}, 400_000);

/* New Game answered, and the next menu's highlight moved: that alone once passed for a game that can be played. */
it('does not take the menu after New Game for play', async () => {
  const results = await check('menu', 'menu', ['touch-tablet-chromium', 'keyboard']);
  for (const result of results.slice(1))
    expect(result).toMatchObject({
      verdict: 'fail',
      reason: expect.stringContaining('"menu" controls, not in play'),
    });
}, 600_000);

/* Chrome shows the controller to the game's frame too, so a game that needs it there passed; Safari and others hide it. */
it('fails a game that loses the controller presses of the app when its frame reads no controller', async () => {
  const results = await check('lost', 'lost', ['controller', 'controller-top']);
  const verdict = Object.fromEntries(results.map(({ id, verdict }) => [id, verdict]));
  expect([verdict.controller, verdict['controller-top']]).toEqual(['pass', 'fail']);
}, 600_000);

it('says when the on-screen controls lie over the start button', async () => {
  const results = await check('covered', 'covered', ['touch-tablet-chromium']);
  expect(results.at(-1)).toMatchObject({ verdict: 'fail', reason: expect.stringContaining('controls lie over it') });
}, 600_000);

/* A bag the game draws a close for: the hand cannot find that close, so a new round goes on, and no one is blamed. */
it('goes on after a screen that a tap opened and no app button closes', async () => {
  const results = await check('trap', 'trap', ['touch-tablet-chromium']);
  expect(results.at(-1)).toMatchObject({
    verdict: 'pass',
    reason: expect.stringMatching(/changed the game: confirm, move\.right, move\.left/u),
  });
}, 600_000);

/*
 * WebKit runs out of memory on some games here. A tab that dies on the press looks just like a dead button, and a game
 * must neither be failed for it nor let out.
 */
it('neither fails nor passes a game when the browser dies during the press', async () => {
  const out = join(root, 'crash-out');
  const dist = makeGame('crash', 'hangs');
  const way = hasWebkit ? 'touch-tablet-webkit' : 'touch-tablet-chromium';
  const run = execFile(process.execPath, [runner, out, JSON.stringify({ dist, software, only: [way] })]);
  /* Half a minute after the title the check has watched it, pressed, and waits for the answer. */
  let title = 0;
  const killer = setInterval(() => {
    if (existsSync(join(out, `${way}-title.png`))) title ||= Date.now();
    if (!title || Date.now() - title < 30_000) return;
    for (const pid of pageProcesses(run.pid!)) process.kill(pid, 'SIGKILL');
  }, 2_000);
  await once(run, 'exit');
  clearInterval(killer);
  const results = JSON.parse(readFileSync(join(out, INPUT_CHECK_RESULT), 'utf8')) as InputResult[];
  expect(results.at(-1)).toMatchObject({ id: way, verdict: 'inconclusive' });
  expect(inputVerdict(results)).toBe('inconclusive');
}, 300_000);

/** The processes below this one that hold a page. */
function pageProcesses(root: number): number[] {
  const all = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line))
    .flatMap((found) => (found ? [{ pid: Number(found[1]), parent: Number(found[2]), args: found[3]! }] : []));
  const below = new Set([root]);
  for (let size = 0; size !== below.size;) {
    size = below.size;
    for (const { pid, parent } of all) if (below.has(parent)) below.add(pid);
  }
  return all
    .filter(({ pid, args }) => below.has(pid) && /WebProcess|--type=renderer/u.test(args))
    .map(({ pid }) => pid);
}
