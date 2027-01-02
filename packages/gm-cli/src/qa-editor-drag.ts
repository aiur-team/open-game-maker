import { gameArena, type Locator } from './qa-editor-game.js';
import { PRESS_MS, NotCovered, press, SAVE_MS, until, type EditorRun } from './qa-editor-run.js';

export type Point = { x: number; y: number };

/** A finger rests on a card before it lifts it; the editor waits 450 ms. */
const REST_MS = 700;
/** A finger covers what it carries, so the card is for a spot this far above it, and further above it on a map. */
const ABOVE_FINGER = { game: 39, map: 83 };
/** How far a placed thing is dragged: past any cell it may stand in. The first way that the game takes counts. */
const WAYS = [
  [80, 0],
  [-80, 0],
  [0, -80],
  [0, 80],
] as const;

/** What moves things: a real finger where the screen has touch, else the mouse. */
export async function pointer({ page, context, size }: Pick<EditorRun, 'page' | 'context' | 'size'>) {
  if (!size.touch) {
    const { mouse } = page;
    return {
      async down({ x, y }: Point) {
        await mouse.move(x, y);
        await mouse.down();
      },
      move: ({ x, y }: Point) => mouse.move(x, y, { steps: 8 }),
      up: () => mouse.up(),
      close: async () => undefined,
    };
  }
  const touch = await context.newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Point) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  let last: Point = { x: 0, y: 0 };
  return {
    async down(at: Point) {
      last = at;
      await send('touchStart', at);
    },
    async move(at: Point) {
      const from = last;
      for (let part = 1; part <= 8; part += 1)
        await send('touchMove', { x: from.x + ((at.x - from.x) * part) / 8, y: from.y + ((at.y - from.y) * part) / 8 });
      last = at;
    },
    up: async () => void (await send('touchEnd')),
    close: () => touch.detach().catch(() => undefined),
  };
}

/** Which of these points a press reaches the stage at: no bar, panel or button lies over them. */
export async function onStage({ page }: Pick<EditorRun, 'page'>, points: Point[]): Promise<Point[]> {
  const free = await page.evaluate(
    (all) =>
      all.map(
        ({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.ev-canvas .surface, canvas[aria-label="Map"]'),
      ),
    points,
  );
  return points.filter((_, index) => free[index]);
}

/**
 * Drags a card onto the stage, to the first spot that takes it and is not beside `taken`. The editor marks a spot it
 * refuses while the card is over it; then the card goes back and the next spot gets its turn.
 */
export async function dragCard(
  run: EditorRun,
  card: Locator,
  spots: () => Promise<Point[]>,
  placed: () => Promise<boolean>,
  taken?: Point,
): Promise<Point> {
  const { page, size } = run;
  await card.scrollIntoViewIfNeeded({ timeout: PRESS_MS });
  const box = await card.boundingBox();
  if (!box) throw new Error('its card is not on the screen');
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const hand = await pointer(run);
  const lift = async () => {
    await hand.down(from);
    if (size.touch) await page.waitForTimeout(REST_MS);
    await hand.move({ x: from.x, y: from.y - 12 });
  };
  const above = ABOVE_FINGER[(await page.locator('canvas[aria-label="Map"]').isVisible()) ? 'map' : 'game'];
  const away = ({ x, y }: Point) => !taken || Math.hypot(x - taken.x, y - taken.y) > 60;
  try {
    await lift();
    /* The panel can make room for what is carried, so the stage is measured now. */
    const free = (await spots()).filter(away);
    for (const [index, { x, y }] of free.entries()) {
      if (index) await lift();
      await hand.move({ x, y: size.touch ? y + above : y });
      await page.waitForTimeout(500);
      const refused = await page.locator('.ev-canvas .gst[data-refused]').isVisible();
      if (refused) await hand.move(from);
      await hand.up();
      if (refused) continue;
      await until('the card was let go over the stage and nothing was placed', SAVE_MS, placed);
      return { x, y };
    }
    if (!free.length) await hand.up();
    throw new Error(
      free.length
        ? `nothing was placed: the editor refused all ${free.length} spots that a card was dragged to`
        : 'nothing was placed: no spot of the stage is free while a card is carried',
    );
  } finally {
    await hand.close();
  }
}

/** A tool of the editor. On a phone they can be folded behind one button, which a person opens first (#4433). */
export async function editorTool({ page }: EditorRun, name: 'Select' | 'Edit') {
  const folded = page.locator('.orb.tools');
  if (await folded.isVisible()) await press(folded);
  const tool = page.locator('.tools').getByRole('button', { name, exact: true });
  if (!(await tool.isVisible())) throw new NotCovered(`this version of the editor has no ${name} tool`);
  return tool;
}

/** Selects the thing at a spot and drags it until `where` says that it stands somewhere else. False if it never does. */
export async function moves(run: EditorRun, spot: Point, where: () => Promise<string>): Promise<boolean> {
  const tool = await editorTool(run, 'Select');
  /* A second press on it selects several. */
  if ((await tool.getAttribute('aria-pressed')) !== 'true') await press(tool);
  const before = await where();
  const hand = await pointer(run);
  try {
    /* A finger moves only what is selected. */
    await hand.down(spot);
    await hand.up();
    await run.page.waitForTimeout(500);
    const ends = await onStage(
      run,
      WAYS.map(([x, y]) => ({ x: spot.x + x, y: spot.y + y })),
    );
    for (const end of ends) {
      await hand.down(spot);
      await hand.move(end);
      await hand.up();
      const moved = until('it stands where it stood', 3_000, async () => (await where()) !== before);
      if (await moved.catch(() => false)) return true;
    }
    return false;
  } finally {
    await hand.close();
  }
}

export async function dragPlaced(run: EditorRun, spot: Point, where: () => Promise<string>): Promise<void> {
  if (!(await moves(run, spot, where))) throw new Error('dragging the placed thing did not move it');
}

/** Where the things of a fight or of a design stand, to tell a move from none. */
export async function standing(run: EditorRun): Promise<string> {
  const { arena } = gameArena(await run.game.messages());
  if (arena) return JSON.stringify(arena.layout.map(({ position }) => position));
  const { entities = {} } = ((await run.api.design()).doc ?? {}) as { entities?: Record<string, { props?: object }> };
  /* `thing` holds its name and its lock. Those are saved a moment after the press and move nothing. */
  const places = Object.entries(entities).map(([id, { props }]) => [id, { ...props, thing: undefined }] as const);
  return JSON.stringify(places.sort(([left], [right]) => (left < right ? -1 : 1)));
}
