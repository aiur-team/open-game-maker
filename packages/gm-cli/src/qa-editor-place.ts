import { gameArena, gameDesign, type Locator } from './qa-editor-game.js';
import type { EditorPlace } from './qa-editor-plan.js';
import {
  dropDraft,
  NotCovered,
  PRESS_MS,
  openEditor,
  press,
  restoreDesign,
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

/** Cards go on what the category shows: an arena, a level, a map scene, or a level and the scenes beside it. */
export async function placeAsset(run: EditorRun, place: EditorPlace): Promise<void> {
  /* An open scene lies over the level and would take the card. The Scenes chip leaves one of the game's own open. */
  if (new URL(run.page.url()).searchParams.has('scene')) {
    await openEditor(run);
    await openPlace(run, place);
  }
  const dead = place.category.canvas !== 'scene' && (await placeInGame(run, place)) === 'dead';
  /* Cards that nobody can press are one fault. A scene is still opened once then, for what else it shows. */
  if (!takesScenes(place) || (dead && run.draft.known)) return;
  try {
    await placeOnScene(run, place, () => stageMiddle(run));
  } finally {
    await dropDraft(run);
    await openEditor(run);
  }
}

/**
 * Puts the first card on the stage and follows it into the running game. A fight is kept by the game alone; a thing
 * on a map is a saved change of the design.
 */
async function placeInGame(run: EditorRun, place: EditorPlace): Promise<'dead' | undefined> {
  const { panel, page } = run;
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
    return dead ? 'dead' : undefined;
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
    if (!placed) {
      skip('change a placed thing and Play', 'nothing could be placed');
      return undefined;
    }
    await run.step(place.label, 'Play has the placed thing', () => playShows(run, () => missingThing(run, from, had)));
    await run.step(place.label, 'back to Edit', () => backToEdit(run), false);
    await run.step(place.label, 'change a placed thing and Play', () => changePlaced(run, spot));
  } finally {
    const takeAway = async () => {
      await restoreDesign(run, before, from);
      /* A fight lives in the page alone: a fresh editor has none. */
      await openEditor(run);
    };
    if (placed) await run.step(place.label, 'take the placed thing away', takeAway, false);
    else if (run.saves.length > from || (await inFight(run)) > had) await takeAway();
  }
  return undefined;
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
async function changePlaced(run: EditorRun, spot: { x: number; y: number }): Promise<void> {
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

/** The middle of the stage that neither the bar on top nor the panel covers. */
async function stageMiddle({ panel, size }: EditorRun) {
  const box = await panel.boundingBox();
  const right = box && box.x > size.width / 3 ? box.x : size.width;
  const bottom = box && box.y > size.height / 3 ? box.y : size.height;
  return { x: right / 2, y: (bottom + 60) / 2 };
}
