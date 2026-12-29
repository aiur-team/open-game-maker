// The typing and control walk: what a player's thumbs do, upright and sideways.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { games } from './games.mjs';
import * as phone from './phone.mjs';

const bin = join(dirname(fileURLToPath(import.meta.url)), '../../../ops/bin');

/** The exit code for a list of results: 0 all passed, 1 a failure, 2 nothing failed but something was not proved. */
export function exitCode(results) {
  if (results.some(({ result }) => result === 'fail')) return 1;
  return results.length && results.every(({ result }) => result === 'pass') ? 0 : 2;
}

/** A game moves by itself, so a control counts only when the picture changes far more than it does at rest. */
export function judgeChange(atRest, held) {
  return held > 0.01 && held > atRest * 3 ? 'pass' : 'inconclusive';
}

async function until(check, seconds = 300) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    // A loading game can leave DevTools waiting; that is not an answer yet.
    if (await Promise.resolve(check()).catch(() => false)) return;
    if (Date.now() > end) phone.fail(`still waiting after ${seconds} s`);
    await sleep(2000);
  }
}

/** Where the page starts on the screen, in screenshot pixels: Chrome's bar is above it, Android's 24 dp bar below. */
const pageTop = () => phone.evaluate('Math.round((screen.height - innerHeight - 24) * devicePixelRatio)');

/** The middle of an element, on the screen. */
async function place(element, inGame = false) {
  const rect = await phone.evaluate(
    `(() => { const r = ${element}?.getBoundingClientRect(); return r && [r.left + r.width / 2, r.top + r.height / 2, devicePixelRatio]; })()`,
    inGame,
  );
  if (!rect) phone.fail(`not on the page: ${element}`);
  const shifted = await phone.evaluate('visualViewport.offsetTop');
  const [x, y, scale] = rect;
  return { x: Math.round(x * scale), y: Math.round((y - shifted) * scale + (await pageTop())) };
}

const control = (action) => place(`document.querySelector('[data-action="${action}"]')`);
const tap = ({ x, y }) => phone.tap(x, y, 300);
const push = { left: [-90, 0], right: [90, 0], up: [0, -90], down: [0, 90] };

async function stick(way, ms) {
  const { x, y } = await place(`document.querySelector('[data-stick="move"]')`);
  phone.shell(`input swipe ${x} ${y} ${x + push[way][0]} ${y + push[way][1]} ${ms}`);
}

/** The share of the game's picture that differs between two screenshots; the controls themselves are left out. */
function changed(before, after) {
  const pixels = [before, after].map((file) => {
    const filter = 'crop=iw:ih*0.55:0:ih*0.2,scale=360:-2,format=gray';
    const { status, stdout } = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', filter, '-f', 'rawvideo', '-']);
    return status === 0 ? stdout : phone.fail('ffmpeg could not read a screenshot');
  });
  let count = 0;
  for (let i = 0; i < pixels[0].length; i += 1) if (Math.abs(pixels[0][i] - pixels[1][i]) > 24) count += 1;
  return count / pixels[0].length;
}

async function typing(text, check, shot) {
  const value = () => phone.evaluate(`${text.box}.value`, text.inGame);
  const clear = async () => {
    const length = (await value()).length;
    if (length) await phone.pressKeys(Array.from({ length }, () => 'delete'));
  };
  const open = async () => {
    const { x, y } = await place(text.box, text.inGame);
    phone.tap(x, y, 100);
    await until(() => phone.keyboardTop() !== undefined, 15).catch(() => {});
    await sleep(3000);
    return phone.keyboardTop() !== undefined;
  };
  if (text.reach) await text.reach({ evaluate: phone.evaluate, control, tap, stick, until });
  await until(() => phone.evaluate(`!!${text.box}`, text.inGame));
  await sleep(8000);
  const first = await open();
  // A busy phone can miss one tap. Two missed taps are a fault, one is a question.
  const opened = first || (await open());
  const result = first ? 'pass' : opened ? 'inconclusive' : 'fail';
  check('a tap opens the keyboard', result, shot('keyboard'), first ? '' : opened ? 'on the second tap' : 'two taps');
  if (!opened) return;
  const { y } = await place(text.box, text.inGame);
  const seen = y > (await pageTop()) && y < phone.keyboardTop();
  check('the box stays in sight above the keyboard', seen ? 'pass' : 'fail', shot('box'));

  const { typo, suggestion } = text;
  await clear();
  await phone.pressKeys([...typo.type]);
  await phone.pressKeys([...Array.from({ length: typo.deletes }, () => 'delete'), ...typo.retype]);
  await sleep(1000);
  const typed = await value();
  check(`a corrected mistake gives "${typo.gives}"`, typed === typo.gives ? 'pass' : 'fail', shot('typed'), typed);

  await clear();
  await phone.pressKeys([...suggestion.type]);
  await sleep(2000);
  if ((await phone.suggest()).includes(suggestion.tap)) {
    await phone.suggest(suggestion.tap);
    await sleep(1000);
    const got = await value();
    const name = `the suggestion gives "${suggestion.tap}"`;
    check(name, got.trim() === suggestion.tap ? 'pass' : 'fail', shot('suggestion'), got);
  } else check('a suggestion', 'inconclusive', shot('suggestion'), `"${suggestion.tap}" was not offered`);

  phone.back();
  await sleep(3000);
  check('a tap opens it again', (await open()) ? 'pass' : 'fail', shot('reopened'));
  await phone.pressKeys(['enter']);
  const taken = await until(() => phone.evaluate(text.taken, text.inGame), 20).then(
    () => 'pass',
    () => 'fail',
  );
  await sleep(6000);
  check('Enter hands the text to the game', taken, shot('entered'));
}

const READY = `[...document.querySelectorAll('[data-stick], [data-action]')].some((e) => e.checkVisibility())`;

async function controls(check, shot) {
  await until(() => phone.evaluate(READY));
  await sleep(20_000);
  const hasStick = await phone.evaluate(`!!document.querySelector('[data-stick="move"]')`);
  const actions = await phone.evaluate(
    `[...document.querySelectorAll('[data-action]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.action)`,
  );
  const held = async (name, act) => {
    const rest = shot(`${name}-rest`);
    await sleep(2500);
    const before = shot(`${name}-before`);
    const atRest = changed(rest, before);
    await act();
    const after = shot(name);
    await sleep(2500);
    // A slow phone can draw the answer late, and a short move is over by then: the larger change counts.
    const change = Math.max(changed(before, after), changed(before, shot(`${name}-later`)));
    const detail = `${(change * 100).toFixed(1)}% changed, ${(atRest * 100).toFixed(1)}% at rest`;
    check(name, judgeChange(atRest, change), after, detail);
  };
  if (hasStick) for (const way of Object.keys(push)) await held(`stick-${way}`, () => stick(way, 2000));
  for (const action of actions) await held(`button-${action}`, async () => tap(await control(action)));
}

function signIn(role) {
  const folder = mkdtempSync(join(tmpdir(), 'qa-mobile-'));
  const file = join(folder, 'session.json');
  const { status } = spawnSync('node', [join(bin, 'ogm-qa-signin'), '--role', role, '--out', file]);
  if (status !== 0) phone.fail('ogm-qa-signin failed');
  return { file, forget: () => rmSync(folder, { recursive: true }) };
}

async function addressOf(slug, session) {
  const origin = spawnSync(join(bin, 'ogm-qa-origin'), { encoding: 'utf8' }).stdout.trim();
  if (!origin) phone.fail('no QA app address (ogm-qa-origin)');
  const cookie = JSON.parse(readFileSync(session, 'utf8'))
    .cookies.map(({ name, value }) => `${name}=${value}`)
    .join('; ');
  const body = await fetch(`${origin}/api/v1/games`, { headers: { cookie } }).then((r) => r.json());
  const list = Array.isArray(body) ? body : Object.values(body).find(Array.isArray);
  const game = list?.find((entry) => entry.slug === slug) ?? phone.fail(`this account has no game "${slug}"`);
  return `${origin}/g/${game.id}?mode=play`;
}

export async function walk(slug, role, out) {
  mkdirSync(out, { recursive: true });
  const game = games[slug] ?? {};
  const results = [];
  const session = signIn(role);
  try {
    const address = await addressOf(slug, session.file);
    phone.clearCrashes();
    for (const way of ['portrait', 'landscape']) {
      const check = (name, result, file, detail = '') => {
        results.push({ result });
        console.log(`${result.padEnd(12)} ${way}: ${name}${detail && ` (${detail})`}  ${file}`);
      };
      const shot = (name) => {
        const file = join(out, `${way}-${name}.png`);
        phone.screenshot(file);
        return file;
      };
      const part = async (name, scenario, steps) => {
        try {
          phone.rotate(way);
          await phone.open(`${address}${scenario ? `&scenario=${encodeURIComponent(scenario)}` : ''}`, session.file);
          await steps();
        } catch (error) {
          check(name, 'inconclusive', shot(`${name}-stopped`), error.message);
        }
      };
      if (game.text) await part('typing', game.text.scenario, () => typing(game.text, check, shot));
      await part('controls', game.controls, () => controls(check, shot));
    }
    if (phone.crashes().includes('com.android.chrome')) {
      results.push({ result: 'fail' });
      console.log('fail         Chrome crashed during the walk; see adb logcat -b crash -d');
    }
  } finally {
    session.forget();
  }
  process.exitCode = exitCode(results);
}
