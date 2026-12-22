import { gameScene } from './qa-editor-game.js';
import type { EditorPlace } from './qa-editor-plan.js';
import { openEditor, press, until, SAVE_MS, type EditorRun } from './qa-editor-run.js';
import { backToEdit, openPlace, playShows } from './qa-editor-walk.js';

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

/** Puts the first card on an open map scene and saves it with the map's own Save, then takes it back, deletes it and plays it. */
export async function placeOnScene(
  run: EditorRun,
  place: EditorPlace,
  spotOf: () => Promise<{ x: number; y: number }>,
) {
  const { page, panel, api } = run;
  const label = `${place.label}, map scene`;
  const top = page.locator('.ctop');
  const save = page.locator('.map-save');
  const read = async (id: string) => (await api.call('GET', `/editor/scenes/${encodeURIComponent(id)}`)) as OpenScene;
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
  const name = await card.getAttribute('aria-label');
  const asset =
    place.chip?.kind === 'assets' ? place.chip.items?.find((item) => item.label === name)?.asset : undefined;
  const count = (doc: unknown) => (asset ? (scenePieces(doc)[asset] ?? 0) : total(scenePieces(doc)));
  const had = count(before.doc);
  const spot = await spotOf();
  /** Presses the map's Save and waits for the scene on the server to have so many of the piece. */
  const saved = async (want: number) => {
    await press(save);
    await until('the scene was not saved', SAVE_MS, async () => {
      const now = count((await read(id)).doc);
      return now === want || `the saved scene has ${now} of it, not ${want}`;
    });
  };
  const placed = await run.step(label, `place ${name} and save`, async () => {
    if (!(await card.isEnabled())) throw new Error('its cards are there, but none of them can be pressed');
    if (asset && !before.models?.[asset] && !before.sprites?.[asset])
      throw new Error(`the game's checkout does not have ${asset}, so the editor cannot place it`);
    await press(card);
    await page.mouse.click(spot.x, spot.y);
    await until('nothing was placed on the free cell', SAVE_MS, async () => (await save.isEnabled()) || false);
    await saved(had + 1);
    return true;
  });
  if (!placed) return;
  const step = (name: 'Undo' | 'Redo') => press(top.getByRole('button', { name, exact: true }));
  await run.step(label, 'one Undo takes the piece back', async () => {
    await step('Undo');
    await saved(had);
    await step('Redo');
    await saved(had + 1);
  });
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
