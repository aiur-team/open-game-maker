#!/usr/bin/env node
// Open one published game at an address of the app and play it (#3308). The check answers nothing itself: the app, the
// API and the game's files are the ones a player gets. The production API once passed every other check while no game
// opened for anybody (#3723). ops/bin/ogm-railway-deploy runs this before a new API stays.
//
// usage: check-game.mjs <app origin> <game id or slug> [--tap '<text> > <text>'] [--delivery] [--picture <file>]
//   --tap       the buttons from the title into play; @x,y is a place on the picture, from 0,0 to 1,1
//   --delivery  also hold the files to the agreed rules: none of the game's comes through the API; a file named by its
//               hash, the app's own included, is kept for good; and a second visit downloads none of those again
//   --picture   where to put a picture of the page when the check fails (PNG)
// OGM_QA_SESSION_COOKIE_NAME and OGM_QA_SESSION_COOKIE hold the session of an account that may play the game. Neither is
// printed. exit 0 it plays; 1 it does not; 64 bad usage.
import { resolve } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL, URL } from 'node:url';
import { parseArgs } from 'node:util';

import { chromium } from 'playwright';

const OPEN_MS = 150_000;
const STEP_MS = 30_000;
/** The whole check. A deploy waits for it, so it may never hang. */
const LIMIT_MS = 8 * 60_000;
/** "Try again" stays this long before it counts: the app retries a slow start once by itself. */
const FAILED_MS = 8_000;
/** The least of the picture that one input has to change, and how far above the game's own movement. */
const ANSWER_SHARE = 0.005;
const OVER_IDLE = 2;
/** A second visit may download this much, or this share of the first: a start page and a file list are never kept. */
const AGAIN_BYTES = 500_000;
const AGAIN_SHARE = 0.05;
/** The click comes first: like a player's, it gives the game the keyboard. */
const INPUTS = ['click', 'ArrowRight', 'ArrowLeft', 'Space', 'ArrowDown', 'Enter'];

const THROUGH_API = /^\/(?:blobs|api\/v1\/artifacts\/(?:bytes|live-bytes|preview-bytes|media|blob))\//u;
const GAME_FILE = /^\/(?:g\/[^/]+\/[^/]+|a|d|frame-bootstrap)\/./u;
/** Named by its hash: the game's files, and what Vite builds for the app. */
const HASHED = /\/[0-9a-f]{64}\.[a-z0-9]+$|^\/assets\/.+-[\w-]{8}\.[a-z0-9]+$/u;
const KINDS = [THROUGH_API, GAME_FILE, HASHED];
const total = (wire) => wire.reduce((sum, { bytes }) => sum + bytes, 0);
const megabytes = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

/** Runs in an empty page: how flat picture `a` is, and the share of it that differs in `b`. */
async function comparePictures([a, b]) {
  const pixels = async (png) => {
    const bitmap = await globalThis.createImageBitmap(
      await (await globalThis.fetch(`data:image/png;base64,${png}`)).blob(),
    );
    const context = new globalThis.OffscreenCanvas(160, 100).getContext('2d');
    context.drawImage(bitmap, 0, 0, 160, 100);
    return context.getImageData(0, 0, 160, 100).data;
  };
  const [first, second] = [await pixels(a), await pixels(b)];
  let [sum, squares, changed] = [0, 0, 0];
  const count = first.length / 4;
  for (let index = 0; index < first.length; index += 4) {
    const light = first[index] * 0.2126 + first[index + 1] * 0.7152 + first[index + 2] * 0.0722;
    sum += light;
    squares += light * light;
    const delta = [0, 1, 2].reduce((most, c) => Math.max(most, Math.abs(first[index + c] - second[index + c])), 0);
    if (delta > 16) changed += 1;
  }
  return { spread: Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2)), changed: changed / count };
}

/** What the page gets of the game's and the app's files, and every request that the app's servers refuse. */
async function watch(page) {
  const files = [];
  const refused = new Set();
  page.on('response', (response) => {
    const url = new URL(response.url());
    const { pathname } = url;
    if (response.status() >= 400 && /^\/(?:api|auth|blobs|g|a|d|frame-bootstrap)\//u.test(pathname))
      refused.add(`HTTP ${response.status()} ${pathname}`);
    if (response.ok() && KINDS.some((kind) => kind.test(pathname)))
      files.push({ url, cache: response.headers()['cache-control'] ?? '' });
  });
  // What came over the wire. Playwright counts a file from the browser's cache at its full size.
  const wire = [];
  const paths = new Map();
  const network = await page.context().newCDPSession(page);
  network.on('Network.responseReceived', ({ requestId, response }) => {
    if (URL.canParse(response.url)) paths.set(requestId, new URL(response.url).pathname);
  });
  network.on('Network.loadingFinished', ({ requestId, encodedDataLength: bytes }) => {
    const path = paths.get(requestId) ?? '';
    if (bytes && KINDS.some((kind) => kind.test(path))) wire.push({ path, bytes });
  });
  await network.send('Network.enable');
  return {
    files,
    wire,
    failure(what) {
      const reasons = [...refused].slice(0, 5);
      return new Error([what, ...(reasons.length ? [`refused: ${reasons.join(', ')}`] : [])].join('; '));
    },
  };
}

/** Opens the game's page and waits until the game runs. Returns how long that took. */
export async function openGame(page, address, openMs, failure) {
  const failed = page.getByRole('button', { name: 'Try again' }).or(page.getByText(/^This game isn’t available/u));
  const started = Date.now();
  await page.goto(address, { waitUntil: 'domcontentloaded' });
  for (let failedAt; ; await delay(250)) {
    if (await failed.first().isVisible()) failedAt ??= Date.now();
    else failedAt = undefined;
    if (failedAt && Date.now() - failedAt > FAILED_MS)
      throw failure(`the game does not open: the app says "${(await failed.first().innerText()).trim()}"`);
    const loading = await page.locator('.game-loading-layer:not(.is-done)').count();
    if (!failedAt && !loading && (await page.locator('.game-frame iframe').count())) return Date.now() - started;
    if (Date.now() - started > openMs) throw failure(`the game does not open: still loading after ${openMs / 1000} s`);
  }
}

/** Presses the buttons that lead from the title into play. */
async function pressTaps(page, picture, taps, failure) {
  for (const text of taps) {
    const place = /^@(0(?:\.\d+)?|1),(0(?:\.\d+)?|1)$/u.exec(text);
    const press = place
      ? clickAt(picture, Number(place[1]), Number(place[2]))
      : page
          .frameLocator('.game-frame iframe')
          .getByText(text, { exact: true })
          .filter({ visible: true })
          .first()
          .click();
    await press.catch(() => {
      throw failure(`the game has no "${text}" to press`);
    });
    await delay(1_500);
  }
}

async function clickAt(picture, x, y) {
  const { width, height } = await picture.boundingBox();
  await picture.click({ position: { x: width * x, y: height * y } });
}

/** The game has to draw something, and one input has to change more of the picture than the game does by itself. */
async function playGame(page, picture, failure, say) {
  const lab = await page.context().newPage();
  let before;
  const look = async () => {
    const now = (await picture.screenshot()).toString('base64');
    const compared = before && (await lab.evaluate(comparePictures, [before, now]));
    before = now;
    return compared;
  };
  // The loading screen fades out over the game, and that is no movement of the game.
  await page
    .locator('.game-loading-layer')
    .waitFor({ state: 'detached' })
    .catch(() => undefined);
  await look();
  const windows = [];
  for (let window = 0; window < 3; window += 1) {
    await delay(800);
    windows.push(await look());
  }
  const spread = Math.max(...windows.map((seen) => seen.spread));
  // The middle one of three: a cut or a flash in one window says nothing about the others.
  const idle = windows.map((seen) => seen.changed).sort((a, b) => a - b)[1];
  if (spread < 2) throw failure('the game draws nothing: its picture is one flat colour');
  say('PASS it draws a picture');
  for (const input of INPUTS) {
    if (input === 'click') await clickAt(picture, 0.5, 0.5);
    // A key the app gets instead can open the app's own menu, which would pass for an answer of the game.
    else if (await page.evaluate(() => globalThis.document.activeElement?.tagName !== 'IFRAME'))
      throw failure('the game does not get the keyboard after a click on it');
    else await page.keyboard.press(input, { delay: 300 });
    await delay(500);
    if (await page.getByRole('dialog').first().isVisible())
      throw failure(`${input} opened a menu of the app over the game`);
    const { changed } = await look();
    if (changed < ANSWER_SHARE || changed <= OVER_IDLE * idle) continue;
    const percent = (share) => `${(share * 100).toFixed(1)} %`;
    say(`PASS it answers (${input}: ${percent(changed)} of the picture, ${percent(idle)} by itself)`);
    return;
  }
  throw failure(`the game does not answer: ${INPUTS.join(', ')} changed nothing it does not do by itself`);
}

/** The agreed rules for a published game's files (#3308). */
async function checkDelivery(seen, openAgain, say) {
  const { files } = seen;
  const byApi = files.find(({ url }) => THROUGH_API.test(url.pathname));
  if (byApi) throw new Error(`a game file came through the API: ${byApi.url.origin}${byApi.url.pathname}`);
  if (!files.some(({ url }) => GAME_FILE.test(url.pathname)))
    throw new Error("no game file was seen, so the check does not know this app's way of loading games");
  const stale = files.find(
    ({ url, cache }) => HASHED.test(url.pathname) && !/max-age=31536000.*immutable/u.test(cache),
  );
  if (stale) throw new Error(`a hashed file is not kept for good: ${stale.url.pathname} says "${stale.cache}"`);
  say('PASS no file came through the API, and hashed files are kept for good');
  const first = [...seen.wire];
  const had = new Set(first.map(({ path }) => path));
  await openAgain();
  await delay(3_000);
  // A file that the first visit was too short for, such as music that starts later, is no second download.
  const again = seen.wire.slice(first.length).filter(({ path }) => had.has(path));
  const kept = again.filter(({ path }) => HASHED.test(path));
  if (kept.length)
    throw new Error(`a second visit downloads ${kept.length} hashed files again, such as ${kept[0].path}`);
  if (total(again) > Math.max(AGAIN_BYTES, total(first) * AGAIN_SHARE))
    throw new Error(`a second visit downloads ${megabytes(total(again))} of ${megabytes(total(first))} again`);
  say(`PASS a second visit downloads ${megabytes(total(again))} again`);
}

/** Throws on the first thing a player would notice. `say` gets one line per step. */
export async function checkGame({ say, launch, limitMs = LIMIT_MS, picture, ...options }) {
  const browser = await chromium.launch(launch);
  let last = 'the start';
  let stuck = false;
  // Closing the browser ends whatever still waits for it.
  const limit = setTimeout(() => {
    stuck = true;
    void browser.close();
  }, limitMs);
  try {
    await runCheck(browser, { ...options, say: (line) => say((last = line)) });
  } catch (error) {
    const [page] = browser.contexts().flatMap((context) => context.pages());
    if (picture) await page?.screenshot({ path: picture, timeout: STEP_MS }).catch(() => undefined);
    throw stuck ? new Error(`the check got stuck after "${last}"`) : error;
  } finally {
    clearTimeout(limit);
    await browser.close();
  }
}

async function runCheck(browser, { origin, game, cookie, taps = [], delivery, context: extra, openMs, say }) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
    ...extra,
  });
  context.setDefaultTimeout(STEP_MS);
  await context.addCookies([{ ...cookie, url: origin, httpOnly: true, secure: true, sameSite: 'Lax' }]);
  const page = await context.newPage();
  const seen = await watch(page);
  // The address behind the app's Play button. Without `mode` an owner gets the draft.
  const address = `${origin}/g/${encodeURIComponent(game)}?mode=play`;
  const open = () => openGame(page, address, openMs ?? OPEN_MS, seen.failure);
  say(`PASS the game opens (${Math.round((await open()) / 1000)} s)`);
  const picture = page.locator('.game-frame');
  await pressTaps(page, picture, taps, seen.failure);
  await playGame(page, picture, seen.failure, say);
  const from = Object.entries(Object.groupBy(seen.files, ({ url }) => url.origin));
  say(
    `files: ${from.map(([o, list]) => `${list.length} from ${o}`).join(', ') || 'none'} (${megabytes(total(seen.wire))})`,
  );
  if (delivery) await checkDelivery(seen, open, say);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const say = (line) => process.stdout.write(`check: ${line}\n`);
  const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = process.env;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      tap: { type: 'string', default: '' },
      delivery: { type: 'boolean', default: false },
      picture: { type: 'string' },
    },
  });
  const [address, game] = positionals;
  if (positionals.length !== 2 || !URL.canParse(address) || !name || !value) {
    process.stderr.write(
      "usage: check-game.mjs <app origin> <game> [--tap '<text> > <text>'] [--delivery], with the QA session in the environment\n",
    );
    process.exit(64);
  }
  const taps = values.tap
    .split('>')
    .map((text) => text.trim())
    .filter(Boolean);
  const { origin, hostname } = new URL(address);
  try {
    // The local Workers runtime has a throwaway certificate.
    const context = { ignoreHTTPSErrors: hostname === '127.0.0.1' };
    const { delivery, picture } = values;
    await checkGame({ origin, game, cookie: { name, value }, taps, delivery, picture, context, say });
  } catch (error) {
    say(`FAIL ${error.message.split('\n')[0]}`);
    process.exit(1);
  }
}
