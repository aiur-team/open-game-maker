import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { boardFor, boardNeedsSlots, compareChips, declaredChips, type EditorPlace } from './qa-editor-plan.js';
import { NotCovered, picture, type EditorRun, type EditorTarget } from './qa-editor-run.js';

type Box = { x: number; y: number; w: number; h: number };
type Edge = 'left' | 'top' | 'right' | 'bottom' | 'height';

/**
 * The parts that the boards and the editor share, by the class names both use, and which edges must agree. What a
 * board fills with its own example (how many lines a panel holds, an amount of energy) is not measured.
 */
export const BOARD_PARTS: Record<string, { selector: string; edges: Edge[] }> = {
  Back: { selector: '.ctop .orb', edges: ['left', 'top', 'right', 'bottom'] },
  'Play and Edit': { selector: '.seg.mode', edges: ['left', 'top', 'right', 'bottom'] },
  categories: { selector: '.catnav', edges: ['top', 'height'] },
  tools: { selector: '.orb.tools, .tools.pane, .tools', edges: ['left', 'top'] },
  drawer: { selector: '.drawer', edges: ['left', 'right', 'bottom'] },
  'right panel': { selector: '.rp', edges: ['left', 'top', 'right'] },
  chips: { selector: '.chiprow', edges: ['left', 'height'] },
};
/** Pixels an edge may be off: rounding and a scrollbar, not another layout. */
export const BOARD_TOLERANCE = 6;

const edge = ({ x, y, w, h }: Box, name: Edge) => ({ left: x, top: y, right: x + w, bottom: y + h, height: h })[name];

/** What differs between a board and the built screen, and the parts of the board that the editor does not have yet. */
export function boardDifferences(board: Record<string, Box>, built: Record<string, Box>) {
  const off: string[] = [];
  const absent: string[] = [];
  for (const [part, { edges }] of Object.entries(BOARD_PARTS)) {
    const [want, have] = [board[part], built[part]];
    if (want && !have) (part === 'tools' ? absent : off).push(part === 'tools' ? part : `${part} is missing`);
    else if (!want && have) off.push(`${part} is not on the board`);
    if (!want || !have) continue;
    for (const name of edges) {
      const by = Math.round(edge(have, name) - edge(want, name));
      if (Math.abs(by) > BOARD_TOLERANCE) off.push(`${part}: ${name} is ${by > 0 ? '+' : ''}${by} px`);
    }
  }
  return { off, absent };
}

/** Runs in the page: the first visible box of each part. */
export function measureParts(parts: Record<string, string>): Record<string, Box> {
  const found: Record<string, Box> = {};
  for (const [name, selector] of Object.entries(parts)) {
    const element = [...document.querySelectorAll(selector)].find((one) => one.getClientRects().length > 0);
    if (!element) continue;
    const { x, y, width, height } = element.getBoundingClientRect();
    found[name] = { x, y, w: width, h: height };
  }
  return found;
}

/** Runs in the page: the names on the chips. The gear and the arrow that folds the panel have none. */
export function chipNames(): string[] {
  const row = [...document.querySelectorAll('.chiprow')].find((one) => one.getClientRects().length > 0);
  return [...(row?.querySelectorAll('.gb, button, a') ?? [])]
    .map((chip) => (chip.textContent ?? '').trim())
    .filter((name, index, all) => name && all.indexOf(name) === index);
}

const SELECTORS = Object.fromEntries(Object.entries(BOARD_PARTS).map(([name, { selector }]) => [name, selector]));

/** The approved boards of this checkout, drawn in the same browser. */
export async function openBoards(root: string, browser: EditorTarget['browser']) {
  const folder = join(root, 'docs/design/ux-canvas/boards');
  if (!existsSync(folder)) return undefined;
  const boards = readdirSync(folder)
    .filter((file) => /^V2.*\.json$/u.test(file))
    .map((file) => {
      const { board } = JSON.parse(readFileSync(join(folder, file), 'utf8')) as {
        board: { title: string; w: number; h: number };
      };
      return { file: file.replace(/\.json$/u, ''), title: board.title, w: board.w, h: board.h };
    });
  const project = join(root, 'docs/design/ux-canvas/project');
  const { serveDesign, designUrl } = await import('./look/parity-design.js');
  const server = await serveDesign(project);
  return {
    boards,
    close: () => server.close(),
    async draw(file: string, width: number, height: number) {
      const context = await browser.newContext({ viewport: { width, height } });
      try {
        const page = await context.newPage();
        const origin = new URL(server.url).origin;
        await context.route('**/*', (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
        );
        await page.goto(designUrl(server.url, project, join(project, file)), { waitUntil: 'load' });
        await page.locator('.ctop').first().waitFor({ timeout: 10_000 });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        return {
          image: await picture(page, { animations: 'disabled' }),
          parts: await page.evaluate(measureParts, SELECTORS),
          chips: await page.evaluate(chipNames),
        };
      } finally {
        await context.close();
      }
    },
  };
}
export type Boards = NonNullable<Awaited<ReturnType<typeof openBoards>>>;

/**
 * Compares where things are with the approved board and keeps both next to each other. The pictures are not scored:
 * a board shows another moment of the game and other values, so a person looks at the sheet.
 */
export async function compareWithBoard(run: EditorRun, boards: Boards | undefined, game: string, place: EditorPlace) {
  const step = 'layout as on its board';
  const board = boards && boardFor(boards.boards, game, place, run.size);
  if (!board) {
    const reason = boards
      ? 'no approved board shows this screen'
      : 'the boards are not in this checkout (docs/design/ux-canvas)';
    run.add({ place: place.label, step, status: 'not covered', reason });
    await chipsAsDeclared(run, place);
    return;
  }
  let absent: string[] = [];
  let want: string[] | undefined;
  await run.step(
    place.label,
    step,
    async () => {
      const drawn = await boards.draw(board.file, run.size.width, run.size.height);
      const built = await run.page.evaluate(measureParts, SELECTORS);
      const differences = boardDifferences(drawn.parts, built);
      absent = differences.absent;
      want = drawn.chips;
      const name = `${run.size.id}-board-${place.label.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}.png`;
      const [{ image }, { compareBoard, compareSheet }] = await Promise.all([
        import('./look/score.js'),
        import('./look/board-compare.js'),
      ]);
      const [left, right] = await Promise.all([image(drawn.image), image(await run.picture())]);
      const sheet = await compareSheet(left, right, compareBoard(left, right, []));
      await writeFile(join(run.out, name), sheet);
      run.log(`             ${run.size.id}  board next to the screen: ${name}`);
      if (boardNeedsSlots(place))
        throw new NotCovered(`its board draws music slots; this game picks music with plain settings (see ${name})`);
      if (differences.off.length) throw new Error(`${differences.off.join('; ')} (${board.title}; see ${name})`);
    },
    false,
  );
  await chipsAsDeclared(run, place, want);
  if (absent.length)
    run.add({
      place: place.label,
      step: `${absent.join(' and ')} as on its board`,
      status: 'not covered',
      reason: 'this version of the editor does not have them',
    });
}

async function chipsAsDeclared(run: EditorRun, place: EditorPlace, drawn: readonly string[] = []) {
  const { fault, gap } = compareChips(await run.page.evaluate(chipNames), declaredChips(place), drawn);
  const check = async () => {
    if (fault) throw new Error(fault);
  };
  await run.step(place.label, 'chips as the game declares them', check, false);
  if (gap) run.add({ place: place.label, step: 'the other chips on its board', status: 'not covered', reason: gap });
}
