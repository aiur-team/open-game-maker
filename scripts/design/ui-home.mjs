#!/usr/bin/env node
/**
 * The home of the app's designs, prototypes/ui/<screen>/ (#3945): the design's code, a still per page and size, and
 * design.json with its source, version, date, Kevin's approval and its pages.
 *
 *   node scripts/design/ui-home.mjs add <screen> --file <html> | --dir <folder>   copy a design in, made public
 *   node scripts/design/ui-home.mjs stills <screen>             draw a still per page and size (needs Playwright)
 *   node scripts/design/ui-home.mjs approve <screen> --words <his words> --url <link>
 *   node scripts/design/ui-home.mjs check                       fail on a design that is incomplete or not public
 *
 * An approval counts only for the version it names. A changed design keeps the old approval and is unapproved.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { publicBytes, publicText, sha256 } from './public-copy.mjs';

export const HOME = 'prototypes/ui';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

export const ownPictures = (root = ROOT) => new Set(Object.keys(readJson(join(root, HOME, 'own-pictures.json'))));

export function screens(root = ROOT) {
  return readdirSync(join(root, HOME), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => entry.name);
}

export const readDesign = (screen, root = ROOT) => readJson(join(root, HOME, screen, 'design.json'));

/** The version of a design is the hash of its code, so it changes only when the design does. */
export function versionOf(screen, design, root = ROOT) {
  return sha256(design.code.map((file) => sha256(readFileSync(join(root, HOME, screen, file)))).join('\n')).slice(
    0,
    12,
  );
}

/** A design starts with its opening page; list its other pages and states when Kevin is asked about them. */
const FIRST_PAGE = [{ name: 'main', shows: 'As it opens', sizes: ['390x844', '1440x900'] }];

export const isApproved = (design) => design.approval?.version === design.version;
/** A page's picture. A design that is only pictures (an approved build) keeps them as PNG, its code. */
export const stillFile = (page, size) => `stills/${page.name}-${size}.${page.picture ? 'png' : 'jpg'}`;

const TEXT = /\.(html|css|js|mjs|json|svg|txt)$/;

/** One file as this public repository may hold it. */
export function publicFile(path, bytes, own) {
  if (!TEXT.test(path)) return publicBytes(bytes, own);
  const { text, grey } = publicText(bytes.toString('utf8'), own);
  return { bytes: Buffer.from(text), grey };
}

/**
 * Puts a design's page, and any files it loads, into its folder. Its pages and approval stay; the version follows the
 * code. `html` may be left out when only other files changed.
 */
export function addDesign(screen, { html, others = new Map(), title, ticket, source, date }, root = ROOT) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(screen)) throw new Error(`not a screen name: ${screen}`);
  const folder = join(root, HOME, screen);
  const own = ownPictures(root);
  let grey = 0;
  const put = (path, bytes) => {
    const result = publicFile(path, bytes, own);
    grey += Number(result.grey);
    const place = resolve(folder, path);
    if (!place.startsWith(`${folder}/`)) throw new Error(`path leaves the design: ${path}`);
    mkdirSync(dirname(place), { recursive: true });
    writeFileSync(place, result.bytes);
  };
  if (html != null) put('prototype.html', Buffer.from(html));
  for (const [path, bytes] of others) put(path, bytes);
  const file = join(folder, 'design.json');
  const old = existsSync(file) ? readJson(file) : { approval: null, code: ['prototype.html'], pages: FIRST_PAGE };
  const given = Object.fromEntries(
    Object.entries({ title, ticket, source, date }).filter(([, value]) => value != null),
  );
  const design = { ...old, ...given, code: [...new Set([...old.code, ...others.keys()])] };
  design.version = versionOf(screen, design, root);
  writeJson(file, design);
  return { design, grey, changed: design.version !== old.version };
}

/** Records Kevin's approval, for the version in this repository and no other. */
export function approve(screen, { words, url, date }, root = ROOT) {
  if (!words || !url) throw new Error("an approval needs Kevin's words and their link");
  const design = readDesign(screen, root);
  if (versionOf(screen, design, root) !== design.version)
    throw new Error(`${screen}: the code is not the recorded version`);
  design.approval = { version: design.version, date: date ?? new Date().toISOString().slice(0, 10), words, url };
  writeJson(join(root, HOME, screen, 'design.json'), design);
}

/** What is wrong with the designs in the repository, one line each. */
export function problems(root = ROOT) {
  const own = ownPictures(root);
  return screens(root).flatMap((screen) => {
    const found = [];
    const folder = join(root, HOME, screen);
    if (!existsSync(join(folder, 'design.json'))) return [`${screen}: no design.json`];
    const design = readDesign(screen, root);
    const missing = design.code.filter((file) => !existsSync(join(folder, file)));
    if (missing.length) return missing.map((file) => `${screen}: ${file} does not exist`);
    if (versionOf(screen, design, root) !== design.version)
      found.push(`${screen}: the code changed, its version did not`);
    for (const key of ['title', 'source', 'date']) if (!design[key]) found.push(`${screen}: no ${key}`);
    if (design.approval && !(design.approval.words && design.approval.url && design.approval.version))
      found.push(`${screen}: an approval needs Kevin's words, their link and the version`);
    if (!design.pages.length) found.push(`${screen}: no pages`);
    for (const page of design.pages)
      for (const size of page.sizes)
        if (isApproved(design) && !existsSync(join(folder, stillFile(page, size))))
          found.push(`${screen}: no still ${stillFile(page, size)}`);
    for (const file of design.code) {
      const text = readFileSync(join(folder, file), 'utf8');
      if (publicText(text, own).text !== text)
        found.push(`${screen}: ${file} holds a picture or address that isn't public`);
    }
    return found;
  });
}

/** Opens one page of a design: its address, its settings, then the clicks and typing that lead to its state. */
export async function openPage(browserPage, folder, design, page) {
  const path = join(folder, page.code ?? design.code[0]);
  const url = pathToFileURL(path).href;
  let html = readFileSync(path, 'utf8');
  for (const [name, value] of Object.entries(page.props ?? {}))
    html = html.replace(new RegExp(`("${name}":\\{[^{}]*"default":)"[^"]*"`), `$1"${value}"`);
  const isPage = (target) => target.href.split(/[?#]/)[0] === url;
  await browserPage.route(isPage, (route) => route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }));
  await browserPage.goto(url + (page.at ?? ''));
  await browserPage.evaluate((name) => name && document.body.classList.add(name), design.bodyClass);
  await browserPage.addStyleTag({
    content: '*,*::before,*::after{animation:none!important;transition:none!important}',
  });
  await browserPage.evaluate(() => document.fonts.ready);
  for (const step of page.steps ?? []) {
    if (step.click) await browserPage.locator(step.click).first().click();
    if (step.type) await browserPage.locator(step.in).first().fill(step.type);
    if (step.show)
      await browserPage
        .locator(step.show)
        .first()
        .evaluate((el) => el.scrollIntoView({ block: 'end' }));
    if (step.scroll)
      await browserPage
        .locator(step.scroll)
        .first()
        .evaluate((el, to) => (el.scrollTop = to), step.to);
  }
  await browserPage.waitForTimeout(600);
}

async function drawStills(screen) {
  const gm = createRequire(join(process.env.OGM_PLAYWRIGHT_FROM ?? join(ROOT, 'packages/gm-verify'), 'package.json'));
  const { chromium } = gm('playwright');
  const design = readDesign(screen);
  const folder = join(ROOT, HOME, screen);
  rmSync(join(folder, 'stills'), { recursive: true, force: true });
  const browser = await chromium.launch();
  try {
    for (const page of design.pages)
      for (const size of page.sizes) {
        const [width, height] = size.split('x').map(Number);
        const context = await browser.newContext({ viewport: { width, height } });
        const tab = await context.newPage();
        tab.setDefaultTimeout(20_000);
        await openPage(tab, folder, design, page);
        await tab.screenshot({ path: join(folder, stillFile(page, size)), type: 'jpeg', quality: 90 });
        await context.close();
        process.stdout.write(`${stillFile(page, size)}\n`);
      }
  } finally {
    await browser.close();
  }
}

/** A design of several files: its index.html, and everything beside it. */
function filesIn(folder) {
  const paths = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const files = new Map(paths.map((path) => [relative(folder, path), readFileSync(path)]));
  const html = files.get('index.html')?.toString('utf8');
  files.delete('index.html');
  return { html, others: files };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(
      ['file', 'dir', 'title', 'ticket', 'source', 'date', 'words', 'url'].map((name) => [name, { type: 'string' }]),
    ),
  });
  const [command, screen] = positionals;
  if (command === 'add' && screen && (values.file || values.dir)) {
    const { design, grey } = addDesign(screen, {
      ...values,
      ...(values.dir ? filesIn(values.dir) : { html: readFileSync(values.file, 'utf8') }),
      ticket: values.ticket && Number(values.ticket),
      source: values.source && { url: values.source },
    });
    process.stdout.write(`${HOME}/${screen} version ${design.version}, ${grey} pictures, clips and sounds greyed\n`);
  } else if (command === 'approve' && screen) {
    approve(screen, values);
    await drawStills(screen);
  } else if (command === 'stills' && screen) await drawStills(screen);
  else if (command === 'check') {
    const found = problems();
    for (const line of found) process.stderr.write(`${line}\n`);
    if (found.length) process.exitCode = 1;
    else process.stdout.write(`${screens().length} designs complete and public\n`);
  } else {
    process.stderr.write(
      'usage: ui-home.mjs add <screen> --file <html> | stills <screen> | approve <screen> --words … --url … | check\n',
    );
    process.exitCode = 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
