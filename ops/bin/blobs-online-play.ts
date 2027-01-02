// The two players of the online Blobs check: what each sees on their own screen, and hands that play their board.
import { blocksTarget } from '../../skills/gm-qa/journeys/two-accounts/blocks-bot.mjs';
import { gameFrame } from '../../skills/gm-qa/journeys/two-accounts/blobs.mjs';
import { harmlessTarget, pairsTarget } from '../../skills/gm-qa/journeys/two-accounts/pairs-bot.mjs';

type Page = import('playwright').Page;
type Attack = { id: string; from: number; to: number; landed?: boolean };
type Board = { style: string; cells: string; cols: number; ticks: number; engine: Record<string, never> };
export type View = {
  /** The game's screen over the board: null while a round is played. */
  screen: string | null;
  heading: string;
  reason: string;
  sides: string[];
  /** The game's own notice about a lost connection. */
  connection: string;
  seat?: number;
  epoch?: string;
  board?: Board;
  attacks: Attack[];
  sums: Record<string, string[]>;
  fps: number[];
};
/** What a player tries to do: fire chains, let an attack land (Blobs only), stay alive, lose fast, or nothing. */
export type Aim = 'attack' | 'take' | 'survive' | 'lose' | 'rest';
export type Player = { name: string; page: Page; touch: boolean; aim: Aim };

const NOTHING: View = {
  screen: 'loading',
  heading: '',
  reason: '',
  sides: [],
  connection: '',
  attacks: [],
  sums: {},
  fps: [],
};

const read = (frame: import('playwright').Frame): Promise<View> =>
  frame.evaluate(() => {
    const qa = window as unknown as {
      __gmQaBoards?: Map<number, { epoch: string; board: Board }>;
      __gmQaAttacks?: Attack[];
      __gmQaFacts?: { sums: Record<string, string[]>; fps: number[] };
    };
    const flow = document.querySelector<HTMLElement>('#blobs-flow');
    const label = (element: Element | null | undefined) =>
      element?.getAttribute('aria-label') ?? element?.textContent ?? '';
    const notice = document.querySelector<HTMLElement>('#blobs-connection');
    const [seat, own] = [...(qa.__gmQaBoards ?? [])].at(-1) ?? [];
    return {
      screen: flow?.dataset.screen ?? null,
      heading: label(flow?.querySelector('.results__heading')),
      reason: label(flow?.querySelector('.results__reason')),
      sides: [...(flow?.querySelectorAll('.results__side') ?? [])].map(label),
      connection: notice && !notice.hidden ? (notice.dataset.kind ?? '') : '',
      ...(own ? { seat, epoch: own.epoch, board: own.board } : {}),
      attacks: qa.__gmQaAttacks ?? [],
      sums: qa.__gmQaFacts?.sums ?? {},
      fps: qa.__gmQaFacts?.fps ?? [],
    };
  });

/** The game's frame if the page has one now; it never waits for it. */
export async function openFrame(page: Page): Promise<import('playwright').Frame | undefined> {
  if (
    !(await page
      .locator('.game-frame iframe')
      .count()
      .catch(() => 0))
  )
    return undefined;
  return gameFrame(page).catch(() => undefined);
}

/** What this player's game shows. While a page loads there is nothing to see yet. */
export async function view({ page }: Player): Promise<View> {
  const frame = await openFrame(page);
  return frame ? read(frame).catch(() => NOTHING) : NOTHING;
}

/** What this player's app handed to the game: the other player's boards and attacks, as they came over the network. */
export const received = ({ page }: Player): Promise<View> => read(page.mainFrame()).catch(() => NOTHING);

/** As long as a tap lasts, and never within one drawn frame, which a game that reads its buttons per frame would miss. */
async function held(page: Page, ms: number): Promise<void> {
  await page.waitForTimeout(ms);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Put a finger on one of the round's buttons and lift it after `ms`. */
export async function press(player: Player, action: string, ms = 50): Promise<void> {
  const { page, touch } = player;
  const box = await page
    .locator(`button[data-action="${action}"]`)
    .boundingBox({ timeout: 1_500 })
    .catch(() => null);
  /* The buttons go away with the round. */
  if (!box) return;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  if (touch) {
    const finger = await page.context().newCDPSession(page);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await held(page, ms);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await finger.detach();
  } else {
    /* Playwright's WebKit can only tap and lift in one frame, so there the pointer is a mouse. */
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await held(page, ms);
    await page.mouse.up();
  }
  await page.waitForTimeout(40);
}

async function drop(player: Player): Promise<void> {
  await press(player, 'softDrop');
  await press(player, 'softDrop');
}

type Target = { orientation: number; column: number };
type Falling = { signature: string; orientation: number; column: number; target: Target | null };

/** The falling piece, and where this player wants it. */
function falling(board: Board, aim: Aim): Falling | undefined {
  const engine = board.engine as unknown as {
    pair?: { orientation: number; pivot: { column: number } };
    pairIds?: unknown;
    piece?: { id: number; orientation: number; x: number };
    queue?: unknown;
  };
  if (engine.pair) {
    const { orientation, pivot } = engine.pair;
    const target =
      aim === 'lose'
        ? { orientation, column: pivot.column }
        : aim === 'take'
          ? harmlessTarget(board)
          : pairsTarget(board, aim === 'attack' ? 2 : 9);
    return { signature: String(engine.pairIds), orientation, column: pivot.column, target };
  }
  if (!engine.piece) return undefined;
  const { id, orientation, x } = engine.piece;
  const best = aim === 'lose' ? { orientation, x } : blocksTarget(board);
  return {
    signature: `${board.cells}:${id}:${JSON.stringify(engine.queue)}`,
    orientation,
    column: x,
    target: best && { orientation: best.orientation, column: best.x },
  };
}

/** Play this player's board until `done`, one press at a time, going only by what their own game shows. */
export async function hands(player: Player, done: () => boolean): Promise<void> {
  let signature = '';
  let tries = 0;
  while (!done()) {
    await player.page.waitForTimeout(60);
    const resume = player.page.getByRole('button', { name: 'Resume', exact: true });
    if (await resume.isVisible().catch(() => false)) await resume.click({ timeout: 2_000 }).catch(() => undefined);
    const { screen, connection, board } = await view(player);
    if (player.aim === 'rest' || screen !== null || connection || !board) continue;
    const piece = falling(board, player.aim);
    if (!piece?.target) continue;
    if (piece.signature !== signature) [signature, tries] = [piece.signature, 0];
    if (tries > 4) continue;
    tries += 1;
    const turns = (piece.target.orientation - piece.orientation + 4) % 4;
    const steps = piece.target.column - piece.column;
    if ((!turns && !steps) || tries > 4) {
      await drop(player);
      tries = 9;
      continue;
    }
    for (let i = 0; i < turns; i += 1) await press(player, 'rotateCW');
    for (let i = 0; i < Math.abs(steps); i += 1) await press(player, steps < 0 ? 'left' : 'right');
    /* The board is published ten times a second: see where the piece ended up before the next press. */
    await player.page.waitForTimeout(170);
  }
}

/** Attacks that landed on `to`, and that the other player's app also received. */
export function landings(to: View, other: View, known: ReadonlySet<string>): Attack[] {
  return to.attacks.filter(
    ({ id, landed, from }) =>
      landed && from !== to.seat && !known.has(id) && other.attacks.some((item) => item.id === id && item.landed),
  );
}

/** How many of the shared sums that both games worked out for the same tick, after `since`, are equal. */
export function agreement(own: View, other: View, since: number): { compared: number; same: number } {
  const both = Object.entries(own.sums).filter(
    ([key]) => Number(key.split(':').at(-1)) > since && other.sums[key]?.length,
  );
  return { compared: both.length, same: both.filter(([key, [sum]]) => other.sums[key]!.includes(sum!)).length };
}
