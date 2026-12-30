#!/usr/bin/env node
// Open every screen of the app as one person and list what goes wrong (#3723), for the first minutes after a switch.
// Run it once for each kind of person. It only reads: the browser's one way out is read-only-gate.mjs, which sends on GET
// and HEAD and keeps everything else back. So a walk as an owner can't change anything. No game starts either, because
// that takes a POST.
//
// usage: walk-app.mjs <origin> --out <dir> [--session <file>] [--game <slug or id>] [--compare <the API's own origin>]
//   --session  who walks: a file that ops/bin/ogm-qa-session or ops/bin/ogm-qa-health-sessions wrote. Without it, a
//              signed-out visitor.
//   --game     open this game's pages and its editor too
//   --compare  ask every GET request of the walk again at the API's own address, and list the answers that differ
// What it prints names no session, pass, mail address or host. <dir> gets a picture of each screen and walk.json with
// every request. Those are private: keep them on the host, and delete them when you are done.
// exit 0 nothing went wrong; 1 something did; 64 bad usage; 65 no session, or one that is not valid there
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL, URL } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

import { chromium } from 'playwright';

import { NOTHING_PAST_THE_GATE, openReadOnlyGate } from './read-only-gate.mjs';

const USAGE =
  'usage: walk-app.mjs <origin> --out <dir> [--session <file>] [--game <slug or id>] [--compare <the API origin>]';
const API = /^\/(?:api|auth)\//u;
/** Both hosts answer a file they don't have, and a request they don't pass on, with the app's own page and 200. */
const WEB_PAGE = 'a web page instead of a file or data';
/** A game page starts its game, which takes a POST. So it waits longer here, and ends with its own "Try again". */
const GAME_PAGE = /^\/(?:g\/[^/?]+(?:\?|$)|play\/)/u;
const FILES =
  /^\/(?:g|h|blobs|frame-bootstrap|frame-runtime)\/|^\/api\/v1\/artifacts\/(?:bytes|live-bytes|preview-bytes|media|blob)\//u;

/** An end with its own exit code. */
class Stop extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** A path that may be kept: without passes, mail addresses, or anything longer than the name of a file. */
const withoutPasses = (path) =>
  path
    .replace(/([?&](?:t|ogm_pass|token|ticket|code|state)=)[^&]+/gu, '$1…')
    .replace(/[^/?&=]*(?:@|%40)[^/?&=]*/gu, '…')
    .replace(/[\w.~%-]{80,}/gu, '…');

/** A path, or what a page says, as it is printed: without IDs and hosts too. */
const shown = (text) =>
  withoutPasses(text)
    .replace(/\b(?:https?|wss?|blob):(?:\/\/)?[^/\s'"]*/gu, '…')
    .replace(/\b([a-z]{1,12})_[\da-zA-Z-]{20,}/gu, '$1_…');

/** The app's screens as [name, path]. Not the screen of one thing, such as a task, a message or an invitation. */
function screens({ id, slug } = {}) {
  const game = id && [
    ['play', `/g/${id}?mode=play`],
    ['game', `/g/${id}`],
    ['play-link', `/play/${slug}`],
    ['reviews', `/${slug}/review`],
    ['versions', `/g/${id}/versions`],
    ['versions-publish', `/g/${id}/versions?step=publish`],
    ['allowed-assets', `/g/${id}/assets`],
    ['asset-scope', `/g/${id}/assets/scope`],
    ['game-resources', `/g/${id}/resources`],
    ['editor', `/g/${id}?mode=edit`],
  ];
  return [
    ['start', '/'],
    ['games', '/all'],
    ['new-game', '/new'],
    ['activity', '/all/activity'],
    ['catalogue', '/all/catalogue'],
    ['settings', '/settings'],
    ['account', '/settings/account'],
    ['resources', '/settings/energy'],
    ['devices', '/settings/devices'],
    ['github', '/connect/github'],
    ['admin', '/admin'],
    ['admin-users', '/admin/users'],
    ['admin-invites', '/admin/invites'],
    ['admin-budgets', '/admin/budgets'],
    ['admin-mail', '/admin/mail'],
    ['admin-energy', '/admin/energy'],
    ['admin-resources', '/admin/resources'],
    ['admin-builds', '/admin/builds'],
    ['admin-intake', '/admin/intake'],
    ['admin-import', '/admin/import'],
    ['admin-ui', '/admin/ui'],
    ...(game || []),
  ];
}

/**
 * What no person should ever get. A server that doesn't have a route says `not_found`; one that has it names the reason.
 * The file routes are the exception: they never say why they refuse. 401 and 403 are refusals, and a request that the
 * page itself dropped is no fault either.
 */
function isFault({ status, error, path, file }) {
  if (typeof status !== 'number') return !/net::ERR_ABORTED/u.test(status);
  if (status >= 500 || status === 429 || error === WEB_PAGE) return true;
  if (status !== 404 || file || path.startsWith('/api/v1/artifacts/')) return false;
  return !API.test(path) || error === 'not_found' || error === 'bytes_not_served_here';
}

/** Record what a page reads from the API, which hosts its files came from, and its crashes. `take()` starts again. */
function recordReads(page, app, gate) {
  let seen = [];
  let files = {};
  let reading = [];
  let crashes = [];
  const add = (method, url, status, error) => {
    const { protocol, origin, host, pathname, search } = new URL(url);
    // The gate answers the rest itself.
    if (!['GET', 'HEAD'].includes(method) || !protocol.startsWith('http')) return undefined;
    const file = FILES.test(pathname) && !(origin === app && pathname.startsWith('/g/'));
    if (file) {
      const key = `${status} ${host}`;
      files[key] = (files[key] ?? 0) + 1;
      if (status === 200) return undefined;
    } else if (!API.test(pathname) && (origin !== app || (status < 400 && !error))) return undefined;
    const entry = { method, origin, path: `${pathname}${search}`, status, error, file: file || undefined };
    seen.push(entry);
    return entry;
  };
  page.on('response', (response) => {
    const request = response.request();
    const isPage = response.headers()['content-type']?.startsWith('text/html');
    const error = isPage && request.resourceType() !== 'document' ? WEB_PAGE : undefined;
    const entry = add(request.method(), response.url(), response.status(), error);
    if (!entry || error || response.status() < 400) return;
    reading.push(
      response.json().then(
        (body) => (entry.error = body.error),
        () => undefined,
      ),
    );
  });
  page.on('requestfailed', (request) => add(request.method(), request.url(), request.failure()?.errorText ?? 'failed'));
  page.on('pageerror', (error) => crashes.push(error.message.split('\n')[0]));
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy|MIME type/u.test(message.text()))
      crashes.push(message.text().split('\n')[0]);
  });
  return {
    /** A slow answer gets `patienceMs` more. One that still hasn't come by then is a fault. */
    async take(patienceMs) {
      for (const end = Date.now() + patienceMs; gate.waiting().length > 0 && Date.now() < end;) await delay(100);
      for (const url of gate.waiting()) add('GET', url, 'no answer');
      // A request that outlives its page never gives up its answer's text.
      await Promise.race([Promise.all(reading), delay(2_000)]);
      const requests = [...new Map(seen.map((entry) => [JSON.stringify(entry), entry])).values()];
      const taken = { requests, files, crashes: [...new Set(crashes)] };
      [seen, files, reading, crashes] = [[], {}, [], []];
      return taken;
    },
  };
}

/** The router's error screen, in the page or in a frame of it, and the app's own for a screen that crashed. */
async function errorScreens(page, isGame) {
  const found = [];
  for (const frame of page.frames()) {
    const text = frame.getByText('Unexpected Application Error');
    if (await text.count().catch(() => 0)) found.push(`an error screen at ${shown(new URL(frame.url()).pathname)}`);
  }
  if (!isGame && (await page.locator('.screen-error').count())) found.push('the screen crashed');
  return found;
}

/** Open each screen and return what it asked for. */
async function walkScreens(page, { origin, gate, list, out, waitMs, say }) {
  const record = recordReads(page, origin, gate);
  const walk = [];
  for (const [name, path] of list) {
    const isGame = GAME_PAGE.test(path);
    const lost = await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' }).then(
      () => '',
      (error) => error.message.split('\n')[0],
    );
    await page.waitForTimeout(isGame ? waitMs * 3 : waitMs);
    const { requests, files, crashes } = await record.take(waitMs * 3);
    await page.screenshot({ path: join(out, `${name}.png`) }).catch(() => say(`no picture of ${name}`));
    // A page that sends people on right away interrupts its own loading. A failed request is in the list already.
    if (lost && !/interrupted by another navigation|net::/u.test(lost))
      requests.push({ method: 'GET', origin, path, status: lost });
    const { pathname, search } = new URL(page.url());
    const faults = requests
      .filter(isFault)
      .map(({ status, error, method, path: at }) => `${status}${error ? ` ${error}` : ''} ${method} ${shown(at)}`)
      .concat(crashes.map((message) => `the page says: ${shown(message)}`))
      .concat(await errorScreens(page, isGame));
    walk.push({ name, path, ended: withoutPasses(`${pathname}${search}`), faults, files, requests });
    say(`${faults.length > 0 ? 'FAIL' : 'ok  '} ${name} -> ${shown(`${pathname}${search}`)}`);
    for (const fault of faults) say(`       ${fault}`);
  }
  return walk;
}

/** What the app asks for only after a game, the editor or an admin page has started. */
const LATER = ({ id } = {}) => [
  '/api/v1/admin/gameplay',
  '/api/v1/admin/assets',
  ...(id ? ['saves', 'editor/fallback', 'scenery/source'].map((what) => `/api/v1/games/${id}/${what}`) : []),
];

/** Ask each GET request of the walk again, at the app's address and at the API's own; return the answers that differ. */
async function compareAnswers(context, walk, { origin, other, cookie, game }) {
  const paths = new Set(
    walk
      .flatMap(({ requests }) => requests)
      .filter(
        (entry) =>
          entry.method === 'GET' &&
          entry.origin === origin &&
          API.test(entry.path) &&
          !/\/(?:stream|transactions)\b/u.test(entry.path),
      )
      .map(({ path }) => path)
      .concat(LATER(game)),
  );
  const session = cookie ? { cookie: `${cookie.name}=${cookie.value}` } : {};
  const ask = (url, headers = {}) =>
    context.request.get(url, { headers: { origin, ...headers }, maxRedirects: 0, timeout: 30_000 }).then(
      (answer) => answer.status(),
      () => 'no answer',
    );
  const different = [];
  for (const path of paths) {
    const [here, there] = await Promise.all([ask(`${origin}${path}`), ask(`${other}${path}`, session)]);
    if (here !== there) different.push(`${here} here, ${there} at the API: GET ${shown(path)}`);
  }
  return { asked: paths.size, different };
}

/** Say who walks, and find the game to open. A person who may not open it still tries its pages. */
async function lookUp(context, { origin, cookie, game: ref, say }) {
  const asGiven = ref && { id: ref, slug: ref };
  if (!cookie) {
    say('signed out');
    return asGiven;
  }
  const me = await context.request.get(`${origin}/api/v1/me`);
  if (!me.ok()) throw new Stop(`the session is not valid there (HTTP ${me.status()})`, 65);
  const { capability, platformRole } = await me.json();
  say(`signed in: ${capability}${platformRole && platformRole !== 'none' ? `, ${platformRole}` : ''}`);
  if (!ref) return undefined;
  const answer = await context.request.get(`${origin}/api/v1/games/resolve/${encodeURIComponent(ref)}`);
  if (answer.ok()) return (await answer.json()).game;
  say(`this person can't open the game (HTTP ${answer.status()})`);
  return asGiven;
}

/** The whole walk as one person. Returns how many things went wrong. `gate` holds the gate's options, for a test. */
export async function walkApp({ origin, cookie, game, compare, out, waitMs = 5_000, args = [], gate: options, say }) {
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const held = {};
  const gate = await openReadOnlyGate({
    options,
    held({ method, url }) {
      const what = `${method} ${shown(url.pathname)}`;
      held[what] = (held[what] ?? 0) + 1;
    },
  });
  let browser;
  try {
    browser = await chromium.launch({ args: [...args, NOTHING_PAST_THE_GATE], proxy: { server: gate.server } });
    const context = await browser.newContext({
      // The certificate the browser sees is the gate's. The gate checks the real one.
      ignoreHTTPSErrors: true,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      viewport: { width: 1440, height: 900 },
    });
    if (cookie) await context.addCookies([{ ...cookie, url: origin, httpOnly: true, secure: true, sameSite: 'Lax' }]);
    const found = await lookUp(context, { origin, cookie, game, say });
    const list = screens(found);
    const page = await context.newPage();
    const walk = await walkScreens(page, { origin, gate, list, out, waitMs, say });
    const requests = walk.flatMap((screen) => screen.requests);
    let faults = walk.flatMap((screen) => screen.faults).length;
    say(`${walk.length} screens, ${requests.length} requests, ${faults} went wrong`);
    if (compare) {
      const { asked, different } = await compareAnswers(context, walk, { origin, other: compare, cookie, game: found });
      say(`${asked} GET requests compared, ${different.length} differ`);
      for (const line of different) say(`       ${line}`);
      faults += different.length;
    }
    // What the last screen sends on being left belongs in the list too.
    await page.goto('about:blank');
    await page.waitForTimeout(500);
    say('kept back, so not checked:');
    for (const [what, times] of Object.entries(held).sort()) say(`  ${times}x ${what}`);
    for (const entry of requests) entry.path = withoutPasses(entry.path);
    writeFileSync(join(out, 'walk.json'), `${JSON.stringify({ screens: walk, held }, null, 1)}\n`, { mode: 0o600 });
    return faults;
  } finally {
    // An open gate would keep the script running.
    await browser?.close();
    gate.close();
  }
}

/** The session in a file of ops/bin/ogm-qa-session. */
function readSession(path) {
  const file = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  const { OGM_QA_SESSION_COOKIE_NAME: name, OGM_QA_SESSION_COOKIE: value } = file;
  if (!name || !value) throw new Stop(`no session in ${path}`, 65);
  return { name, value };
}

function readArguments() {
  const string = { type: 'string' };
  const options = { out: string, session: string, game: string, compare: string };
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options });
    if (positionals.length !== 1 || !values.out) throw new TypeError();
    return { ...values, app: new URL(positionals[0]), compare: values.compare && new URL(values.compare).origin };
  } catch {
    throw new Stop(USAGE, 64);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { app, session, game, compare, out } = readArguments();
    const faults = await walkApp({
      origin: app.origin,
      cookie: session && readSession(session),
      game,
      compare,
      out,
      args: ['--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist'],
      // The local Workers runtime has a throwaway certificate.
      gate: { rejectUnauthorized: app.hostname !== '127.0.0.1' },
      say: (line) => process.stdout.write(`${line}\n`),
    });
    process.exitCode = faults > 0 ? 1 : 0;
  } catch (error) {
    // Only the first line: below it, Playwright lists the headers of a request that failed, and with them the session.
    const [message] = error.message.split('\n');
    process.stderr.write(`walk-app: ${error instanceof Stop ? message : shown(message)}\n`);
    process.exitCode = error instanceof Stop ? error.code : 1;
  }
}
