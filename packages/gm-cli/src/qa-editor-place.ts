import { dragCard, dragPlaced, onStage, standing, type Point } from './qa-editor-drag.js';
import { gameArena, gameDesign, type Locator } from './qa-editor-game.js';
import type { EditorPlace } from './qa-editor-plan.js';
import {
  dropDraft,
  NotCovered,
  PRESS_MS,
  openEditor,
  press,
  restoreDesign,
  SAVE_MS,
  until,
  type EditorRun,
} from './qa-editor-run.js';
import { placeOnScene, takesScenes } from './qa-editor-scene.js';
import { backToEdit, openPlace, playShows } from './qa-editor-walk.js';

const NOT_BUILT = 'this version of the editor lacks the asset tools and cards for it';

/** How many things the fight in the running game has. */
const inFight = async ({ game }: EditorRun) => gameArena(await game.messages()).arena?.layout.length ?? 0;

/** The things of a design by id: what a map keeps. */
const entityIds = (doc: unknown) => Object.keys((doc as { entities?: object } | undefined)?.entities ?? {});

/** Cards go on what the category shows: the running game, or a map scene where the category can have one open. */
export async function placeAsset(run: EditorRun, place: EditorPlace): Promise<void> {
  if (takesScenes(place)) {
    try {
      await placeOnScene(run, place);
    } finally {
      await dropDraft(run);
      await openEditor(run);
    }
    if (place.category.canvas === 'level')
      run.add({
        place: place.label,
        step: 'place on the level without a scene',
        status: 'not covered',
        reason: 'the running game may take no pieces where it stands, so the check opens a scene for them',
      });
    return;
  }
  /* An open scene lies over the running game and would take the card. The Scenes chip leaves one of the game's own open. */
  if (new URL(run.page.url()).searchParams.has('scene')) {
    await openEditor(run);
    await openPlace(run, place);
  }
  await placeInGame(run, place);
}

/** Where a card is tried, as parts of the stage: its middle first, then further and further out. */
const TRIES = [0.5, 0.3, 0.7, 0.1, 0.9]
  .flatMap((y, _, parts) => parts.map((x) => ({ x, y })))
  .sort((a, b) => fromMiddle(a) - fromMiddle(b));
function fromMiddle({ x, y }: Point) {
  return Math.hypot(x - 0.5, y - 0.5);
}

/** The points of the stage to try that a press reaches: no bar, panel or button lies over them. */
export async function stageSpots(run: EditorRun): Promise<Point[]> {
  const { panel, size } = run;
  const box = await panel.boundingBox();
  const right = box && box.x > size.width / 3 ? box.x : size.width;
  const bottom = box && box.y > size.height / 3 ? box.y : size.height;
  return onStage(
    run,
    TRIES.map(({ x, y }) => ({ x: right * x, y: 60 + (bottom - 60) * y })),
  );
}

/**
 * Picks a card and taps it onto the stage, on the first spot that takes it. The editor marks a spot it refuses, and then
 * the next one gets its turn. An editor that does neither, or refuses them all, is at fault.
 */
export async function placeCard(
  run: EditorRun,
  card: Locator,
  placed: () => Promise<boolean>,
  ms = SAVE_MS,
): Promise<Point> {
  const { page } = run;
  await press(card);
  const spots = await stageSpots(run);
  if (spots.length === 0) throw new Error('nothing was placed: no spot of the stage takes a press with a card in hand');
  const mark = page.locator('.ev-canvas .gst[data-refused]');
  for (const spot of spots) {
    /* The mark of the last spot stays until the mouse has left the stage. */
    await card.hover({ timeout: PRESS_MS });
    await page.mouse.click(spot.x, spot.y);
    let marked = 0;
    const { taken } = await until('nothing was placed, and the editor did not refuse the spot', ms, async () => {
      if (await placed()) return { taken: true };
      /* The mark can come from the mouse on its way, before the press itself is answered. */
      marked = (await mark.count()) ? marked + 1 : 0;
      return marked > 1 && { taken: false };
    });
    if (taken) return spot;
  }
  throw new Error(`nothing was placed: the editor refused all ${spots.length} spots that were tried`);
}

/**
 * Puts the first card on the stage and follows it into the running game. A fight is kept by the game alone; a thing
 * on a map is a saved change of the design.
 */
async function placeInGame(run: EditorRun, place: EditorPlace): Promise<void> {
  const { panel } = run;
  const skip = (step: string, reason: string) => run.add({ place: place.label, step, status: 'not covered', reason });
  const cards = panel.locator('.scr .tile[aria-pressed]');
  const card = cards.and(panel.locator(':enabled')).first();
  await card.waitFor({ timeout: 10_000 }).catch(() => undefined);
  /* The finished cards come with a search. The plain ones stand in for them until then, and only place in a fight. */
  const built = await panel.getByRole('button', { name: 'Search assets', exact: true }).isVisible();
  if (!(await card.isVisible())) {
    /* A finished card that nobody can press is a fault, not a part that is still to come. */
    const dead = built && (await cards.first().isVisible());
    if (dead)
      run.add({
        place: place.label,
        step: 'place a thing and Play',
        status: 'failed',
        reason: 'its cards are there, but none of them can be pressed',
        shots: [await run.shot(`${place.label} cards`)],
      });
    else skip('place a thing and Play', built ? 'it shows no cards' : NOT_BUILT);
    skip('change a placed thing and Play', 'nothing could be placed');
    return;
  }
  const from = run.saves.length;
  const before = await run.api.design();
  const had = await inFight(run);
  let spot: Point | undefined;
  try {
    const landed = async () => (await inFight(run)) > had || run.saves[from] !== undefined;
    const placed = await run.step(place.label, `place ${await card.getAttribute('aria-label')}`, () =>
      placeCard(run, card, landed, built ? SAVE_MS : 8_000).catch((error: unknown) => {
        throw built ? error : new NotCovered(NOT_BUILT);
      }),
    );
    spot = placed;
    if (!placed) return skip('change a placed thing and Play', 'nothing could be placed');
    await run.step(place.label, 'Play has the placed thing', () => playShows(run, () => missingThing(run, from, had)));
    await run.step(place.label, 'back to Edit', () => backToEdit(run), false);
    await dragInGame(run, place, card, placed);
    await run.step(place.label, 'change a placed thing and Play', () => changePlaced(run, placed));
  } finally {
    const takeAway = async () => {
      await restoreDesign(run, before, from);
      /* A fight lives in the page alone: a fresh editor has none. */
      await openEditor(run);
    };
    if (spot) await run.step(place.label, 'take the placed thing away', takeAway, false);
    else if (run.saves.length > from || (await inFight(run)) > had) await takeAway();
  }
}

/** Moves the placed thing like a person does, takes that back, and drags one more card in. */
async function dragInGame(run: EditorRun, place: EditorPlace, card: Locator, spot: Point): Promise<void> {
  const where = () => standing(run);
  const before = await where();
  const moved = await run.step(place.label, 'drag the placed thing', async () => {
    await dragPlaced(run, spot, where);
    return true;
  });
  if (moved)
    await run.step(
      place.label,
      'Undo puts the dragged thing back',
      async () => {
        await press(run.page.locator('.ctop').getByRole('button', { name: 'Undo', exact: true }));
        await until('it still stands elsewhere', SAVE_MS, async () => (await where()) === before);
      },
      false,
    );
  await run.step(place.label, 'drag a card in', async () => {
    /* On desktop the settings of what is selected can cover the cards. */
    if (!(await card.isVisible())) await openPlace(run, place);
    const had = await where();
    await dragCard(
      run,
      card,
      () => stageSpots(run),
      async () => (await where()) !== had,
      spot,
    );
  });
}

async function missingThing(run: EditorRun, from: number, had: number): Promise<string | undefined> {
  const log = await run.game.messages();
  if (run.saves[from]) {
    const there = entityIds(gameDesign(log));
    const want = entityIds((await run.api.design()).doc);
    return want.every((id) => there.includes(id)) ? undefined : 'the game lacks the placed thing';
  }
  const { arena, refused } = gameArena(log);
  if (refused) return `the game refused it: ${refused}`;
  return arena?.phase === 'play' && arena.layout.length > had ? undefined : 'the fight lacks the placed thing';
}

/** Opens the properties of the thing at a spot with the Edit tool, moves it a little there and follows that into Play. */
async function changePlaced(run: EditorRun, spot: Point): Promise<void> {
  const { page, panel } = run;
  const tool: Locator = page.locator('.tools').getByRole('button', { name: 'Edit', exact: true });
  if (!(await tool.isVisible())) throw new NotCovered('this version of the editor has no Edit tool');
  await press(tool);
  await page.mouse.click(spot.x, spot.y);
  const across = panel.getByRole('spinbutton', { name: 'Position X', exact: true });
  /* On desktop the properties are a part of the panel, under the cards. */
  const sheet = page.locator('.ev[data-shows="properties"], [data-editor-nav="right"] .sect').first();
  await until('pressing it with the Edit tool opened no properties', PRESS_MS, () => sheet.isVisible());
  if (!(await across.isVisible())) throw new NotCovered('its properties have no position to change');
  const from = run.saves.length;
  const value = Number(await across.inputValue()) + 0.25;
  await across.fill(String(value));
  await across.press('Enter');
  await playShows(run, async () => {
    const log = await run.game.messages();
    const held = run.saves[from] ? gameDesign(log) : gameArena(log).arena?.layout;
    return hasNumber(held, value) ? undefined : `the game has no ${value} for its position`;
  });
}

const hasNumber = (held: unknown, value: number): boolean =>
  held === value ||
  (typeof held === 'object' && held !== null && Object.values(held).some((one) => hasNumber(one, value)));
