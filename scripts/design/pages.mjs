#!/usr/bin/env node
/**
 * Every designed page of the app, and the `Design:` lines that name them (#3945). A line pins one page:
 *
 *   Design: prototypes/ui/review-everywhere#chat 390x844,1440x900 @f770e121c4d2
 *   Design: docs/design/ux-canvas/project/NgGenre.dc.html 390x844 @0f1e2d3c4b5a
 *
 * that is the page (and its state after #), the sizes meant, and the version it was approved or built in.
 *
 *   node scripts/design/pages.mjs [words…]   print the lines of the pages that match; without words, print them all
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { sha256 } from './public-copy.mjs';
import { HOME, isApproved, readDesign, screens } from './ui-home.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const CANVAS = 'docs/design/ux-canvas';
const STOP = new Set(
  'the and for with from into game games one all new make add its not prod still screen page app'.split(' '),
);
const wordsOf = (text) => (text.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((word) => !STOP.has(word));

const fileVersion = (root, path) => sha256(readFileSync(join(root, path))).slice(0, 12);

function canvasPage(root, board, screen) {
  const path = `${CANVAS}/project/${board}.dc.html`;
  const place = join(root, CANVAS, 'boards', `${board}.dc.html.json`);
  if (!existsSync(join(root, path))) return [];
  const { w = 390, h = 844 } = existsSync(place) ? JSON.parse(readFileSync(place, 'utf8')).board : {};
  /* A Prod board is a picture of the app, kept where nothing was designed. */
  const designed = !board.startsWith('Prod');
  const { name, route } = screen;
  return [{ path, id: board, name, route, designed, sizes: [`${w}x${h}`], version: fileVersion(root, path) }];
}

/** Every page: { path, id, name, route, sizes, version, designed, approved }. */
export function allPages(root = ROOT) {
  const own = screens(root).flatMap((screen) => {
    const design = readDesign(screen, root);
    return design.pages.map((page) => ({
      path: `${HOME}/${screen}#${page.name}`,
      id: screen,
      name: `${design.title}: ${page.shows}`,
      screenName: design.title,
      route: design.route,
      ticket: design.ticket,
      designed: true,
      approved: isApproved(design),
      sizes: page.sizes,
      version: design.version,
    }));
  });
  const links = join(root, CANVAS, 'project/prototype-links.json');
  if (!existsSync(links)) return own;
  const canvas = JSON.parse(readFileSync(links, 'utf8')).screens.flatMap((screen) =>
    [screen.board, ...Object.values(screen.variants ?? {})].flatMap((board) => canvasPage(root, board, screen)),
  );
  return [...own, ...canvas, ...comparedPages(root, new Set(canvas.map(({ id }) => id)))];
}

/** The boards the design check compares that are not in the prototype: without a page no line could name them. */
function comparedPages(root, listed) {
  const compared = join(root, 'apps/web/design-parity/screens.json');
  if (!existsSync(compared)) return [];
  const boards = new Map(
    Object.values(JSON.parse(readFileSync(compared, 'utf8')).screens).flatMap(({ source, route }) => {
      const board = source.startsWith(`${CANVAS}/project/`) && /([^/]+)\.dc\.html$/.exec(source)?.[1];
      return board && !listed.has(board) ? [[board, { name: board, route }]] : [];
    }),
  );
  return [...boards].flatMap(([board, screen]) => canvasPage(root, board, screen));
}

export const lineOf = ({ path, sizes, version }) => `Design: ${path} ${sizes.join(',')} @${version}`;

/** The `Design:` lines of a ticket or pull request. */
export function designLines(body) {
  return [...body.matchAll(/^[ \t>*-]*Design:[ \t]*(.+)$/gm)].map(([raw, text]) => {
    const path = /(?:prototypes\/ui|docs\/design)\/[^\s`)@,]+/.exec(text)?.[0];
    const version = /@([0-9a-f]{12})\b/.exec(text)?.[1];
    const none = /^none\b[:.( ]*(.*)$/i.exec(text)?.[1];
    return { raw, path, version, none, sizes: text.match(/\b\d{3,4}x\d{3,4}\b/g) ?? [] };
  });
}

/** What is wrong with one line: '' when it names a page as the repository has it now. */
export function lineProblem(line, pages) {
  if (!line.path) return 'it names no page in the repository';
  const page = pages.find((one) => one.path === line.path);
  if (!page) {
    const states = pages.filter((one) => one.path.startsWith(`${line.path.replace(/\/$/, '')}#`));
    if (states.length) return `name the states: ${states.map((one) => one.path.split('#')[1]).join(', ')}`;
    return `${line.path} does not exist`;
  }
  if (!line.sizes.length || !line.version) return `sizes or version are missing: ${lineOf(page)}`;
  const unknown = line.sizes.filter((size) => !page.sizes.includes(size));
  if (unknown.length) return `${line.path} has no size ${unknown.join(', ')}, only ${page.sizes.join(', ')}`;
  if (line.version !== page.version) return `${line.path} is now version ${page.version}`;
  return '';
}

/**
 * The pages a ticket is certainly about: the design made for it, the boards it names as `Board`, Board.dc.html or
 * #play-Board, or the screen whose name of two or more words is all in its title. `maybe` holds one-word matches, which
 * are only suggested: "Review" in a sentence is not the Review board.
 */
export function matchPages({ number, title, body }, pages) {
  const made = pages.filter((page) => number && page.ticket === number);
  if (made.length) return { sure: made, maybe: [] };
  const text = `${title}\n${body}`;
  const isNamed = ({ id, path }) =>
    [`\`${id}\``, `${id}.dc.html`, `#play-${id}`].some((name) => text.includes(name)) ||
    (path.startsWith(HOME) && text.includes(`${HOME}/${id}`));
  const named = pages.filter(isNamed);
  if (named.length) return { sure: named, maybe: [] };
  const given = new Set(wordsOf(title));
  const scored = pages
    .map((page) => ({ page, words: new Set(wordsOf(page.screenName ?? page.name)) }))
    .filter(({ words }) => words.size && [...words].every((word) => given.has(word)));
  const best = Math.max(0, ...scored.map(({ words }) => words.size));
  const top = scored.filter(({ words }) => words.size === best).map(({ page }) => page);
  return best >= 2 ? { sure: top, maybe: [] } : { sure: [], maybe: top };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const words = process.argv.slice(2).join(' ').toLowerCase().split(' ').filter(Boolean);
  for (const page of allPages()) {
    if (!words.every((word) => `${page.path} ${page.name} ${page.route}`.toLowerCase().includes(word))) continue;
    process.stdout.write(`${page.designed ? lineOf(page) : `no design    ${page.path}`}    ${page.name}\n`);
  }
}
