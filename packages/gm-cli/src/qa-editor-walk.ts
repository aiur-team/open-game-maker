import type { ControlDecl } from '@ogm/contracts/browser';

import { gameArena, gameMode, gameScene, missingChange, notRestored, type Locator } from './qa-editor-game.js';
import { placeAsset } from './qa-editor-place.js';
import { dragTarget, holds, same, type EditorPlace, type SetCommand } from './qa-editor-plan.js';
import {
  dropDraft,
  editorState,
  NotCovered,
  openEditor,
  press,
  restoreDesign,
  SAVE_MS,
  savedChange,
  until,
  type EditorRun,
} from './qa-editor-run.js';
import { floorCards, paintFloor } from './qa-editor-scene.js';

export const button = (scope: { getByRole: EditorRun['page']['getByRole'] }, name: string) =>
  scope.getByRole('button', { name, exact: true });

/** Opens the editor again when an earlier step left it closed, playing or broken. */
export async function readyToEdit(run: EditorRun): Promise<void> {
  const state = await editorState(run.page);
  if (state?.bridgeState !== 'ready' || !(await run.board.isVisible())) await openEditor(run);
  else if (gameMode(await run.game.messages()) === 'play') await backToEdit(run);
}

/** Opens a place by the names a creator reads: its category, its chips, or the gear. */
export async function openPlace(run: EditorRun, { category, chips, kind }: EditorPlace): Promise<void> {
  const { page, panel } = run;
  for (const name of ['Show the categories', 'Expand the panel', 'Show the panel'])
    if (await button(page, name).isVisible()) await press(button(page, name));
  const categories = page.getByRole('navigation', { name: 'Categories' });
  if (await categories.isVisible()) await press(button(categories, category.label));
  const row = panel.getByRole('group', { name: 'Subcategories' });
  if (kind === 'gear') {
    const gear = button(row, 'Settings');
    if ((await gear.getAttribute('aria-pressed')) !== 'true') await press(gear);
    /* With a scene open the gear shows the scene's settings; the category's own are one step up. */
    const crumbs = panel.getByRole('navigation', { name: 'Breadcrumbs' });
    if ((await crumbs.getByRole('button').count()) > 2) await press(button(crumbs, category.label));
  }
  for (const [index, chip] of chips.entries()) {
    /* A group opens with its first chip, and then its own chips stand where the group was. */
    const last = index === chips.length - 1;
    if (last || (await button(row, chip).isVisible())) await press(button(row, chip));
  }
  const open = kind === 'gear' ? 'Settings' : chips.at(-1)!;
  await until(`${open} did not open`, 5_000, async () => {
    const pressed = await button(row, open).getAttribute('aria-pressed');
    return pressed === 'true' || 'its chip is not pressed';
  });
}

/** Presses Play and waits until the running game itself is playing, with the change in it. */
export async function playShows(run: EditorRun, missing: () => Promise<string | undefined>): Promise<void> {
  await press(button(run.page, 'Play'));
  await until('the change was not in the running game', run.waitMs, async () => {
    await runningGame(run);
    if (gameMode(await run.game.messages()) !== 'play') return 'the game never got Play';
    return (await missing()) ?? true;
  });
  await gameShows(run);
}

/** What the app says about the game. One that stopped will never show anything, so nobody waits for it. */
async function runningGame(run: EditorRun) {
  const state = await editorState(run.page);
  if (state?.errorCode) throw new Error(`the game stopped: ${state.errorCode}`);
  return state;
}

/** A game that took the change and then broke or never finished loading has not shown it. */
async function gameShows(run: EditorRun): Promise<void> {
  await until('the game did not show', run.waitMs, async () => {
    const state = await runningGame(run);
    if (state?.bridgeState !== 'ready') return `the game is ${state?.bridgeState}`;
    return (await run.page.locator('.game-loading-layer').isVisible()) ? 'it is still loading' : true;
  });
}

export async function backToEdit(run: EditorRun): Promise<void> {
  await press(button(run.page, 'Edit'));
  await until('the game did not go back to Edit', run.waitMs, async () => {
    const mode = gameMode(await run.game.messages());
    return mode === 'edit' || `the game is in ${mode}`;
  });
}

const EASY = ['toggle', 'choice', 'slider', 'count'];
/** The controls a pointer can change with one press or drag, the surest first. A long list opens without its advanced ones. */
export const operable = (controls: readonly ControlDecl[]) =>
  controls
    .filter(({ widget }) => EASY.includes(widget.kind))
    .sort((a, b) => EASY.indexOf(a.widget.kind) - EASY.indexOf(b.widget.kind))
    .sort((a, b) => Number(a.tier === 'advanced') - Number(b.tier === 'advanced'));

/** Drags a slider like a finger does, far enough that the value certainly changes. */
async function dragSlider(run: EditorRun, slider: Locator): Promise<void> {
  await slider.scrollIntoViewIfNeeded();
  const read = async () => Number(await slider.inputValue());
  const [min, max] = await Promise.all(['min', 'max'].map(async (name) => Number(await slider.getAttribute(name))));
  const before = await read();
  const box = await slider.boundingBox();
  if (!box) throw new Error('the slider is not on the screen');
  const y = box.y + box.height / 2;
  const { mouse } = run.page;
  await mouse.move(box.x + (box.width * (before - min!)) / (max! - min! || 1), y);
  await mouse.down();
  await mouse.move(box.x + box.width * dragTarget(min!, max!, before), y, { steps: 6 });
  await mouse.up();
  if ((await read()) === before) throw new Error(`dragging the slider left it at ${before}`);
}

export async function changeControl(
  run: EditorRun,
  { label, widget }: { label: string; widget: { kind: string } },
): Promise<void> {
  if (widget.kind === 'toggle') return press(run.panel.getByRole('switch', { name: label, exact: true }));
  if (widget.kind !== 'choice') return dragSlider(run, run.panel.getByRole('slider', { name: label, exact: true }));
  const options = run.panel.getByRole('group', { name: label, exact: true }).getByRole('button', { pressed: false });
  if (await options.count()) return press(options.first());
  const select = run.panel.getByRole('combobox', { name: label, exact: true });
  const now = await select.inputValue();
  const values = await select
    .locator('option')
    .evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value));
  await select.selectOption(values.find((value) => value !== now)!);
}

/** Changes one value, follows it to the server and into the running game, and puts it back. */
export async function changeSavePlay(
  run: EditorRun,
  label: string,
  what: string,
  change: () => Promise<void>,
  fallback?: unknown,
) {
  const from = run.saves.length;
  const before = await run.api.design();
  let command: SetCommand | undefined;
  try {
    command = await run.step(label, `change ${what} and save`, async () => {
      await change();
      const { commands } = await savedChange(run, from);
      const set = commands.find(({ op, control }) => op === 'set' && control) as SetCommand | undefined;
      if (!set) throw new Error('the save holds no new value');
      if (!holds((await run.api.design()).doc, set))
        throw new Error('the server answered, but its design lacks the new value');
      return set;
    });
    const saved = command;
    if (!saved)
      run.add({ place: label, step: 'Play has the change', status: 'not covered', reason: 'nothing was saved' });
    else {
      await run.step(label, 'Play has the change', () =>
        playShows(run, async () => missingChange(await run.game.messages(), saved)),
      );
      await run.step(label, 'back to Edit', () => backToEdit(run), false);
    }
  } finally {
    await run.step(
      label,
      'Undo puts it back',
      async () => {
        const { how, why } = await restoreDesign(run, before, from);
        if (how === 'server')
          throw new Error(`Undo did not bring the old value back (${why}); the check put it back on the server`);
        if (how === 'same' && command) throw new Error('the change was gone before Undo');
        if (how === 'same') throw new NotCovered('nothing was saved');
        await until(
          'the old value was not back in the game',
          run.waitMs,
          async () => notRestored(await run.game.messages(), command!, before.doc, fallback) ?? true,
        );
      },
      false,
    );
  }
}

async function walkControls(run: EditorRun, place: EditorPlace) {
  const [control] = operable(place.controls);
  if (control)
    return changeSavePlay(run, place.label, control.label, () => changeControl(run, control), control.default);
  const kinds = [...new Set(place.controls.map(({ widget }) => widget.kind))].join(', ');
  const reason = place.controls.length
    ? `it only has ${kinds} controls, which this check cannot work`
    : place.kind === 'gear'
      ? 'it only has the grid, which is kept on this device and never reaches the game'
      : 'it has no controls';
  run.add({ place: place.label, step: 'change, save and Play', status: 'not covered', reason });
}

async function walkSound(run: EditorRun, place: EditorPlace) {
  for (const control of place.controls) {
    const slot = run.panel.getByRole('region', { name: control.label, exact: true });
    const remove = slot.getByRole('button', { name: /^Remove /u }).first();
    if (!(await remove.isVisible())) continue;
    const track = (await remove.getAttribute('aria-label'))!.slice('Remove '.length);
    return changeSavePlay(
      run,
      place.label,
      `${control.label} (without ${track})`,
      () => press(remove),
      control.default,
    );
  }
  run.add({
    place: place.label,
    step: 'change, save and Play',
    status: 'not covered',
    reason: 'none of its slots holds a sound to remove',
  });
}

/** The test chip saves nothing: the proof is the fight that the game got. */
async function walkTest(run: EditorRun, place: EditorPlace) {
  const { panel, game, page } = run;
  let from = 0;
  const picked = await run.step(place.label, 'pick another card and change it', async () => {
    const other = panel.locator('.scr button[aria-pressed="false"]').first();
    if (await other.isVisible()) await press(other);
    const slider = panel.locator('.scr').getByRole('slider').first();
    if (!(await slider.isVisible()))
      return { name: await panel.locator('.scr button[aria-pressed="true"]').first().innerText() };
    await dragSlider(run, slider);
    return { value: Number(await slider.inputValue()) };
  });
  try {
    const played = await run.step(place.label, 'Test plays it in the game', async () => {
      from = (await game.messages()).length;
      await press(button(panel, 'Test'));
      await until('the fight was not in the running game', run.waitMs, async () => {
        const log = await game.messages();
        const { arena, refused } = gameArena(log, from > log.length ? 0 : from);
        if (refused) throw new Error(`the game refused the fight: ${refused}`);
        if (arena?.phase !== 'play' || arena.layout.length === 0) return 'the game got no fight';
        const values = Object.values(arena.layout[0]!.data ?? {});
        if (picked?.value !== undefined && !values.includes(picked.value))
          return `the fight has ${JSON.stringify(values).slice(0, 80)}, not ${picked.value}`;
        return gameMode(log) === 'play' || 'the game never got Play';
      });
      await gameShows(run);
    });
    if (played === undefined && run.rows.at(-1)?.status === 'failed') return;
    await run.step(place.label, 'back to Edit', () => backToEdit(run), false);
  } finally {
    const reset = button(panel, 'Reset');
    if (await reset.isVisible().catch(() => false)) await reset.click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(300);
  }
}

type ListedScene = { id: string; name?: string; fields?: Record<string, unknown> };

/** Changes one of the open scene's own settings, behind the gear, and saves them. */
async function changeSceneField(run: EditorRun, place: EditorPlace, saved: () => Promise<ListedScene | undefined>) {
  const step = 'change a setting of the scene and save';
  const fields = place.chip?.kind === 'scenes' ? (place.chip.fields ?? []) : [];
  const field = fields.find(({ kind }) => EASY.includes(kind));
  if (!field) {
    run.add({ place: place.label, step, status: 'not covered', reason: 'it has no setting this check can work' });
    return undefined;
  }
  return run.step(place.label, step, async () => {
    const before = (await saved())?.fields?.[field.id] ?? field.default;
    await press(button(run.panel.getByRole('group', { name: 'Subcategories' }), 'Settings'));
    await changeControl(run, { label: field.label, widget: field });
    await press(button(run.panel, 'Save'));
    return until('the setting was not saved', SAVE_MS, async () => {
      const value = (await saved())?.fields?.[field.id];
      return value !== undefined && !same(value, before) && { id: field.id, value };
    });
  });
}

/** Tries the open scene in the game, or presses Play where the game has no Try. */
async function playScene(run: EditorRun, { id, name }: ListedScene, field?: { id: string; value: unknown }) {
  const { game, page, panel } = run;
  const tryIt = button(panel, 'Try it');
  const trying = await tryIt.isVisible();
  const from = trying ? (await game.messages()).length : 0;
  /* What a try came to when it does not play. A message goes away again; the game's own answer stays. */
  const said = page
    .locator('.ogm-glass-toast')
    .filter({ hasText: `${name}: ` })
    .first();
  await press(trying ? tryIt : button(page, 'Play'));
  await until('the scene was not in the running game', run.waitMs, async () => {
    const log = await game.messages();
    const told = gameScene(log, from, trying);
    /* Without Try the scene is only shown for editing until Play, and an older answer can still stand there. */
    if (told?.refused && (trying || gameMode(log) === 'play'))
      throw new Error(`the game refused the scene: ${told.refused}`);
    if (trying && (await said.isVisible()))
      throw new Error(`the scene did not play: ${await said.innerText({ timeout: 1_000 }).catch(() => 'no reason')}`);
    await runningGame(run);
    if ((told?.opening.doc as { scene?: string } | undefined)?.scene !== id)
      return 'the game was never given this scene';
    const fields = told?.opening.fields as Record<string, unknown> | undefined;
    if (field && !same(fields?.[field.id], field.value))
      return `the game has ${field.id} as ${JSON.stringify(fields?.[field.id])}, not ${JSON.stringify(field.value)}`;
    return gameMode(log) === 'play' || 'the game never got Play';
  });
  await gameShows(run);
}

/** A new scene as a draft, so that no scene of the game itself is touched. */
async function walkScenes(run: EditorRun, place: EditorPlace) {
  const { panel, api, game, draft } = run;
  const list = async () =>
    /* A game without any scene yet answers "not found". */
    (
      (await api.call('GET', '/editor/scenes').catch((error: unknown) => {
        if (String(error).includes('HTTP 404')) return { scenes: [] };
        throw error;
      })) as { scenes: ListedScene[] }
    ).scenes;
  const before = await list();
  const fresh = async () => (await list()).find(({ id }) => before.every((old) => old.id !== id));
  const name = `Editor check ${run.size.id}`;
  let asked = false;
  let made: ListedScene | undefined;
  try {
    made = await run.step(place.label, 'make a new scene, name it and save', async () => {
      const create = button(panel, 'New scene');
      if (!(await create.isVisible())) throw new NotCovered('this game cannot make scenes from the editor');
      asked = true;
      await press(create);
      const scene = await until('no new scene on the server', run.waitMs, fresh);
      draft.scene = scene.id;
      const input = panel.getByRole('textbox', { name: 'Scene name' });
      await input.fill(name);
      await input.press('Enter');
      return until('the name was not saved', run.waitMs, async () =>
        (await list()).find((one) => one.id === scene.id && one.name === name),
      );
    });
    const scene = made;
    if (!scene) return;
    const cards = floorCards(place);
    const painted =
      !cards ||
      (await run.step(place.label, 'paint some floor and save', async () => {
        await paintFloor(run, scene.id, cards);
        await openPlace(run, place);
        return true;
      }));
    const changed = await changeSceneField(run, place, async () => (await list()).find(({ id }) => id === scene.id));
    const field = (await game.ready())?.sceneFields ? changed : undefined;
    if (changed && !field)
      run.add({
        place: place.label,
        step: 'Play has the setting of the scene',
        status: 'not covered',
        reason: "this build of the game is too old to be told a scene's settings",
      });
    if (!painted) {
      const [step, reason] = ['Play opens the new scene in the game', 'the scene has nothing in it to play'];
      run.add({ place: place.label, step, status: 'not covered', reason });
      return;
    }
    await run.step(place.label, 'Play opens the new scene in the game', () => playScene(run, scene, field));
    await run.step(place.label, 'back to Edit', () => backToEdit(run), false);
  } finally {
    /* The server can have made it after the step gave up. */
    if (asked) draft.scene ??= (await fresh())?.id;
    const id = draft.scene;
    if (id)
      await run.step(
        place.label,
        'delete the new scene',
        async () => {
          await openPlace(run, place).catch(() => undefined);
          const remove = button(panel, `Delete ${name} draft`);
          if (await remove.isVisible().catch(() => false))
            await remove.click({ timeout: 5_000 }).catch(() => undefined);
          const gone = async () => (await list()).every((scene) => scene.id !== id);
          if (await until('gone', 5_000, gone).catch(() => false)) {
            draft.scene = undefined;
            return;
          }
          await dropDraft(run);
          throw new Error('Delete did not remove it; the check deleted it on the server');
        },
        false,
      );
  }
}

/** Opens one place, compares it with its board, changes something there and follows the change into the game. */
export async function walkPlace(run: EditorRun, place: EditorPlace, compare: () => Promise<void>): Promise<void> {
  const opened = await run.step(place.label, 'open', async () => {
    await readyToEdit(run);
    await openPlace(run, place);
    return true;
  });
  if (!opened) {
    run.add({
      place: place.label,
      step: 'change, save and Play',
      status: 'not covered',
      reason: 'the screen did not open',
    });
    return;
  }
  await compare();
  if (place.kind === 'sound') await walkSound(run, place);
  else if (place.kind === 'test') await walkTest(run, place);
  else if (place.kind === 'scenes') await walkScenes(run, place);
  else if (place.kind === 'assets') await placeAsset(run, place);
  else await walkControls(run, place);
  if (place.kind === 'gear' && place.category.canvas === 'arena') {
    const built = await button(run.panel, 'Save layout').isVisible();
    run.add({
      place: place.label,
      step: 'Load layout and Save layout',
      status: 'not covered',
      reason: built ? 'the check has no step for them yet' : 'the editor does not have them yet (#3717)',
    });
  }
  for (const action of place.actions)
    run.add({
      place: place.label,
      step: `press ${action}`,
      status: 'not covered',
      reason: 'the game decides what it does, and it may erase a save',
    });
}
