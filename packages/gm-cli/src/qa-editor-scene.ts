import { dragCard, dragPlaced, type Point } from './qa-editor-drag.js';
import { gameScene, type Locator } from './qa-editor-game.js';
import { placeCard, stageSpots } from './qa-editor-place.js';
import { editorPlaces, type EditorPlace } from './qa-editor-plan.js';
import { NotCovered, openEditor, press, until, SAVE_MS, type EditorRun } from './qa-editor-run.js';
import { backToEdit, button, openPlace, playShows } from './qa-editor-walk.js';

type SceneDoc = { layers?: Record<string, { tiles?: Record<string, unknown> }>; objects?: Record<string, unknown> };
type OpenScene = { rev: number; doc: SceneDoc; models?: Record<string, unknown>; sprites?: Record<string, unknown> };

/** How often each asset stands in a scene, on its cells and as things. */
export function scenePieces(doc: unknown): Record<string, number> {
  const { layers = {}, objects = {} } = (doc ?? {}) as SceneDoc;
  const pieces = [
    ...Object.values(objects),
    ...Object.values(layers).flatMap(({ tiles }) => Object.values(tiles ?? {})),
  ];
  const count: Record<string, number> = {};
  for (const piece of pieces) {
    const asset = typeof piece === 'string' ? piece : (piece as { asset?: string } | null)?.asset;
    if (asset) count[asset] = (count[asset] ?? 0) + 1;
  }
  return count;
}

const readScene = async ({ api }: EditorRun, id: string) =>
  (await api.call('GET', `/editor/scenes/${encodeURIComponent(id)}`)) as OpenScene;

/** The chip whose cards can draw a floor on a scene of this category: the one with the brush, else its first cards. */
export function floorCards({ category }: EditorPlace): EditorPlace | undefined {
  const cards = editorPlaces([category], []).filter(({ kind }) => kind === 'assets');
  return cards.find(({ chip }) => chip?.kind === 'assets' && chip.brush) ?? cards[0];
}

/**
 * Paints a small floor on the open scene and saves it: a game has nothing to play in an empty one, and may want a few
 * cells in one piece. Without a brush it is a single piece.
 */
export async function paintFloor(run: EditorRun, id: string, cards: EditorPlace): Promise<true> {
  const { page, panel } = run;
  const save = page.locator('.map-save');
  await save.waitFor({ timeout: run.waitMs });
  await openPlace(run, cards);
  const brush = button(panel, 'Brush');
  const paints = (await brush.isVisible()) && (await brush.isEnabled());
  if (paints && (await brush.getAttribute('aria-pressed')) !== 'true') await press(brush);
  const all = panel.locator('.scr .tile[aria-pressed]');
  await all
    .first()
    .waitFor({ timeout: 10_000 })
    .catch(() => {
      throw new NotCovered(`${cards.label} shows no cards to paint with`);
    });
  const floors = all.and(panel.getByRole('button', { name: /\b(floor|ground)\b/iu }));
  const spot = await placeCard(run, ((await floors.count()) ? floors : all).first(), () => save.isEnabled());
  /* The mark under the mouse is the cell. A line past its middle goes from cell to cell over their sides, on a square
     map and on a diamond one, and a second line below it makes the floor wide enough to stand on. */
  const cell = paints && (await page.locator('.ev-canvas .gst > svg').first().boundingBox());
  if (cell) {
    const [left, right] = [spot.x - 1.25 * cell.width, spot.x + 1.25 * cell.width];
    const [upper, lower] = [spot.y + cell.height / 4, spot.y + 1.25 * cell.height];
    await page.mouse.move(left, upper);
    await page.mouse.down();
    await page.mouse.move(right, upper, { steps: 20 });
    await page.mouse.move(right, lower, { steps: 8 });
    await page.mouse.move(left, lower, { steps: 20 });
    await page.mouse.up();
  }
  await press(save);
  return until(
    'the scene was not saved with its floor',
    SAVE_MS,
    async () => total(scenePieces((await readScene(run, id)).doc)) > 0,
  );
}

/** A draft of the check's own, so that no scene of the game is touched. */
async function draftScene(run: EditorRun): Promise<string> {
  const body = { name: `Editor check ${run.size.id} cards` };
  const { doc } = (await run.api.call('POST', '/editor/scenes', body)) as { doc: { scene: string } };
  run.draft.scene = doc.scene;
  return doc.scene;
}

/** Whether cards can also go on a map scene there: the category is for scenes, or lists them beside the level. */
export const takesScenes = ({ category }: EditorPlace) =>
  category.canvas === 'scene' ||
  (category.canvas === 'level' && category.subcategories.some(({ kind }) => kind === 'scenes'));

/** What a drag needs to know of the open scene: the card that was placed and where the piece stands. */
type OnScene = { place: EditorPlace; label: string; id: string; card: Locator; spot: Point; undo(): Promise<void> };

/** Moves the placed piece like a person does and drags one more card in. One Undo takes each of them back. */
async function dragOnScene(run: EditorRun, { place, label, id, card, spot, undo }: OnScene) {
  const save = run.page.locator('.map-save');
  /** Saves the map and reads what it holds now: its Save has nothing to do while nothing changed. */
  const drawn = async () => {
    if (await save.isEnabled()) await press(save);
    await until('the scene was not saved', SAVE_MS, async () => !(await save.isEnabled()));
    const { layers, objects } = (await readScene(run, id)).doc;
    return JSON.stringify([layers, objects]);
  };
  const back = (was: string) => async () => {
    await undo();
    await until('one Undo did not take it back', SAVE_MS, async () => (await drawn()) === was);
  };
  const stood = await drawn();
  const dragged = await run.step(label, 'drag the placed piece', () =>
    dragPlaced(run, spot, drawn).then(() => true as const),
  );
  if (dragged) await run.step(label, 'Undo puts the dragged piece back', back(stood), false);
  const carried = await run.step(label, 'drag a card in', async () => {
    if (!(await card.isVisible())) await openPlace(run, place);
    await dragCard(
      run,
      card,
      () => stageSpots(run),
      async () => save.isEnabled(),
      spot,
    );
    await until('the scene was not saved with it', SAVE_MS, async () => (await drawn()) !== stood);
    return true;
  });
  if (carried) await run.step(label, 'Undo takes the dragged card back', back(stood), false);
}

/** Puts the first card on an open map scene and saves it with the map's own Save, then takes it back, deletes it and plays it. */
export async function placeOnScene(run: EditorRun, place: EditorPlace) {
  const { page, panel } = run;
  const label = `${place.label}, map scene`;
  const top = page.locator('.ctop');
  const save = page.locator('.map-save');
  const read = (id: string) => readScene(run, id);
  const id = await run.step(label, 'open a draft scene', async () => {
    const scene = await draftScene(run);
    await openEditor(run, scene);
    await save.waitFor({ timeout: run.waitMs });
    await openPlace(run, place);
    return scene;
  });
  if (!id) return;
  /* What no card changes is checked once for each size. */
  const first = !run.draft.known;
  run.draft.known = true;
  if (first)
    await run.step(label, 'one Undo and one Redo', async () => {
      for (const name of ['Undo', 'Redo']) {
        const shown = await page.getByRole('button', { name, exact: true }).filter({ visible: true }).count();
        if (shown !== 1) throw new Error(`${shown} ${name} buttons show while a map scene is open`);
      }
    });
  const before = await read(id);
  const card = panel.locator('.scr .tile[aria-pressed]').first();
  await card.waitFor({ timeout: 10_000 }).catch(() => undefined);
  if (!(await card.isVisible())) {
    run.add({ place: label, step: 'place a thing and save', status: 'not covered', reason: 'it shows no cards' });
    return;
  }
  const name = await card.getAttribute('aria-label');
  const asset =
    place.chip?.kind === 'assets' ? place.chip.items?.find((item) => item.label === name)?.asset : undefined;
  const count = (doc: unknown) => (asset ? (scenePieces(doc)[asset] ?? 0) : total(scenePieces(doc)));
  const had = count(before.doc);
  /** Presses the map's Save and waits for the scene on the server to have so many of the piece. */
  const saved = async (want: number) => {
    await press(save);
    await until('the scene was not saved', SAVE_MS, async () => {
      const now = count((await read(id)).doc);
      return now === want || `the saved scene has ${now} of it, not ${want}`;
    });
  };
  const spot = await run.step(label, `place ${name} and save`, async () => {
    if (!(await card.isEnabled())) throw new Error('its cards are there, but none of them can be pressed');
    if (asset && !before.models?.[asset] && !before.sprites?.[asset])
      throw new Error(`the game's checkout does not have ${asset}, so the editor cannot place it`);
    const taken = await placeCard(run, card, () => save.isEnabled());
    await saved(had + 1);
    return taken;
  });
  if (!spot) return;
  const step = (name: 'Undo' | 'Redo') => press(top.getByRole('button', { name, exact: true }));
  await run.step(label, 'one Undo takes the piece back', async () => {
    await step('Undo');
    await saved(had);
    await step('Redo');
    await saved(had + 1);
  });
  await dragOnScene(run, { ...{ place, label, id, card, spot }, undo: () => step('Undo') });
  await run.step(label, 'Trash deletes the piece', async () => {
    await press(page.locator('.tools').getByRole('button', { name: 'Trash', exact: true }));
    await page.mouse.click(spot.x, spot.y);
    await until('Trash deleted nothing', SAVE_MS, async () => (await save.isEnabled()) || false);
    await saved(had);
    await step('Undo');
    await saved(had + 1);
  });
  await run.step(label, 'Play has the placed piece', () =>
    playShows(run, async () => {
      const { doc } = (gameScene(await run.game.messages())?.opening ?? {}) as { doc?: { scene?: string } };
      if (doc?.scene !== id) return 'the game was never given this scene';
      return count(doc) === had + 1 ? undefined : `the game has ${count(doc)} of it, not ${had + 1}`;
    }),
  );
  await run.step(label, 'back to Edit', () => backToEdit(run), false);
  if (first)
    await run.step(label, 'Undo still works after Play', async () => {
      await save.waitFor({ timeout: run.waitMs });
      await step('Undo');
      await saved(had);
    });
}

const total = (pieces: Record<string, number>) => Object.values(pieces).reduce((sum, one) => sum + one, 0);
