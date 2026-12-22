import { gameArena, gameDesign, type Locator } from './qa-editor-game.js';
import type { EditorPlace } from './qa-editor-plan.js';
import { NotCovered, openEditor, press, restoreDesign, until, type EditorRun } from './qa-editor-run.js';
import { backToEdit, dragSlider, playShows } from './qa-editor-walk.js';

const NOT_BUILT = 'this version of the editor lacks the asset tools and cards for it';

/** How many things the fight in the running game has. */
const inFight = async ({ game }: EditorRun) => gameArena(await game.messages()).arena?.layout.length ?? 0;

/** The things of a design by id: what a map keeps. */
const entityIds = (doc: unknown) => Object.keys((doc as { entities?: object } | undefined)?.entities ?? {});

/**
 * Puts the first card on the stage and follows it into the running game. A fight is kept by the game alone; a thing
 * on a map is a saved change of the design.
 */
export async function placeAsset(run: EditorRun, place: EditorPlace): Promise<void> {
  const { panel, page } = run;
  const skip = (step: string, reason: string) => run.add({ place: place.label, step, status: 'not covered', reason });
  const cards = panel.locator('.scr .tile[aria-pressed]');
  const card = cards.and(panel.locator(':enabled')).first();
  await card.waitFor({ timeout: 10_000 }).catch(() => undefined);
  /* The finished cards come with a search. The plain ones stand in for them until then, and only place in a fight. */
  const built = await panel.getByRole('button', { name: 'Search assets', exact: true }).isVisible();
  if (!(await card.isVisible())) {
    /* A finished card that nobody can press is a fault, not a part that is still to come. */
    if (built && (await cards.first().isVisible()))
      run.add({
        place: place.label,
        step: 'place a thing and Play',
        status: 'failed',
        reason: 'its cards are there, but none of them can be pressed',
        shots: [await run.shot(`${place.label} cards`)],
      });
    else skip('place a thing and Play', built ? 'it shows no cards' : NOT_BUILT);
    skip('properties of a placed thing', 'nothing could be placed');
    return;
  }
  const from = run.saves.length;
  const before = await run.api.design();
  const had = await inFight(run);
  const spot = await stageMiddle(run);
  let placed: true | undefined;
  try {
    placed = await run.step(place.label, `place ${await card.getAttribute('aria-label')}`, async () => {
      await press(card);
      await page.mouse.click(spot.x, spot.y);
      const landed = async () => (await inFight(run)) > had || run.saves[from] !== undefined;
      return until('nothing was placed', built ? 20_000 : 8_000, landed).catch((error: unknown) => {
        throw built ? error : new NotCovered(NOT_BUILT);
      });
    });
    if (!placed) return skip('properties of a placed thing', 'nothing could be placed');
    await run.step(place.label, 'Play has the placed thing', () => playShows(run, () => missingThing(run, from, had)));
    await run.step(place.label, 'back to Edit', () => backToEdit(run), false);
    await run.step(place.label, 'properties of a placed thing', () => changePlaced(run, spot));
  } finally {
    const takeAway = async () => {
      await restoreDesign(run, before, from);
      /* A fight lives in the page alone: a fresh editor has none. */
      await openEditor(run);
    };
    if (placed) await run.step(place.label, 'take the placed thing away', takeAway, false);
    else if (run.saves.length > from || (await inFight(run)) > had) await takeAway();
  }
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

/** Opens the properties of the thing at a spot with the Edit tool, and changes its first slider. */
async function changePlaced(run: EditorRun, spot: { x: number; y: number }): Promise<void> {
  const { page, panel } = run;
  const tool: Locator = page.locator('.tools').getByRole('button', { name: 'Edit', exact: true });
  if (await tool.isVisible()) await press(tool);
  await page.mouse.click(spot.x, spot.y);
  const open = async () => (await run.board.getAttribute('data-shows')) === 'properties';
  if (!(await until('closed', 5_000, open).catch(() => false)))
    throw new NotCovered('pressing it with the Edit tool opened no properties in this version');
  const slider = panel.getByRole('slider').first();
  if (!(await slider.isVisible())) throw new NotCovered('its properties have no slider to change');
  const from = run.saves.length;
  await dragSlider(run, slider);
  const value = Number(await slider.inputValue());
  await until('the new value was not in the game', run.waitMs, async () => {
    const log = await run.game.messages();
    const held = run.saves[from] ? gameDesign(log) : gameArena(log).arena?.layout;
    return hasNumber(held, value) || `the game has no ${value} for it`;
  });
}

const hasNumber = (held: unknown, value: number): boolean =>
  held === value ||
  (typeof held === 'object' && held !== null && Object.values(held).some((one) => hasNumber(one, value)));

/** The middle of the stage that neither the bar on top nor the panel covers. */
async function stageMiddle({ panel, size }: EditorRun) {
  const box = await panel.boundingBox();
  const right = box && box.x > size.width / 3 ? box.x : size.width;
  const bottom = box && box.y > size.height / 3 ? box.y : size.height;
  return { x: right / 2, y: (bottom + 60) / 2 };
}
