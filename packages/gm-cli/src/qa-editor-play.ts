import type { ControlDecl } from '@ogm/contracts/browser';

import { editorTime, gameArena, missingChange } from './qa-editor-game.js';
import { same, type EditorManifest, type EditorPlace, type SetCommand } from './qa-editor-plan.js';
import { placeCard } from './qa-editor-place.js';
import {
  NotCovered,
  openEditor,
  press,
  restoreDesign,
  savedChange,
  SAVE_MS,
  until,
  type EditorRun,
} from './qa-editor-run.js';
import { backToEdit, button, changeControl, openPlace, operable, playShows, readyToEdit } from './qa-editor-walk.js';

export const PLAY = 'Play';
const STILL_MS = 500;

/**
 * What the editor offers around one test: a switch, the settings that show while playing, and time. A fight has them
 * all, so the check puts a card in the arena where the game has one. Everything is taken back afterwards.
 */
export async function checkPlay(run: EditorRun, manifest: EditorManifest, places: readonly EditorPlace[]) {
  const names = (await run.game.ready())?.editor ?? [];
  const { test = [], play = [] } = manifest.editor;
  const skip = (step: string, reason: string) => run.add({ place: PLAY, step, status: 'not covered', reason });
  const cards = places.find(({ kind, category }) => kind === 'assets' && category.canvas === 'arena');
  const toggle = names.includes('test') ? test.find(({ widget }) => widget.kind === 'toggle') : undefined;
  const from = run.saves.length;
  const before = await run.api.design();
  try {
    await readyToEdit(run);
    const fights = cards && (toggle || play.length > 0) && (await startFight(run, cards));
    if (fights && toggle)
      await run.step(PLAY, 'a test switch reaches the game', () => switchOn(run, cards, toggle.label, toggle.id));
    else skip('a test switch reaches the game', noSwitch(names, test.length, Boolean(cards)));
    if (play.length === 0) {
      skip('change a setting while playing', 'the game names nothing for it (editor.play)');
      return skip('pause, step and slow down the game', 'its buttons come with the settings while playing');
    }
    const plays = await run.step(PLAY, 'open the settings while playing', async () => {
      await readyToEdit(run);
      await playShows(run, async () => undefined);
      /* It stays as the person left it. */
      if (!(await button(run.page, 'Fold the play settings').isVisible()))
        await press(button(run.page, 'Play settings'));
      return true;
    });
    if (!plays) return;
    const [control] = operable(manifest.controls.filter(({ id }) => play.includes(id)));
    if (control) await changeInPlay(run, control);
    else skip('change a setting while playing', 'it names none that this check can work');
    if (names.includes('time')) await workTime(run);
    else skip('pause, step and slow down the game', 'this build of the game has no clock that can be slowed');
  } finally {
    await run.step(PLAY, 'everything is as before', () => takeBack(run, before, from), false);
  }
}

function noSwitch(names: readonly string[], declared: number, hasArena: boolean) {
  if (!declared) return 'the game declares no test switch';
  if (!names.includes('test')) return 'this build of the game takes no test switches';
  return hasArena ? 'there was no fight to use it in' : 'the game has no arena to use it in';
}

async function startFight(run: EditorRun, cards: EditorPlace) {
  return run.step(PLAY, 'put a card in the arena', async () => {
    await openPlace(run, cards);
    const card = run.panel.locator('.scr .tile[aria-pressed]:enabled').first();
    const placed = async () => (gameArena(await run.game.messages()).arena?.layout.length ?? 0) > 0;
    await placeCard(run, card, placed);
    return true;
  });
}

/** A switch is no setting: it goes to the game with the fight, and nothing is saved. */
async function switchOn(run: EditorRun, cards: EditorPlace, label: string, id: string) {
  const saves = run.saves.length;
  await openPlace(run, { ...cards, chips: [], kind: 'gear' });
  const control = run.panel.getByRole('switch', { name: label, exact: true });
  const value = (await control.getAttribute('aria-checked')) !== 'true';
  await press(control);
  await playShows(run, async () => {
    const { arena } = gameArena(await run.game.messages());
    if (arena?.phase !== 'play') return 'the game got no fight';
    return arena.test?.[id] === value ? undefined : `the fight has ${id} as ${JSON.stringify(arena.test?.[id])}`;
  });
  if (run.saves.length > saves) throw new Error('the switch was saved into the design');
  await backToEdit(run);
}

/** The setting changes in the run that goes on, and Discard brings the old one back. */
async function changeInPlay(run: EditorRun, control: ControlDecl) {
  const from = run.saves.length;
  const before = await run.api.design();
  const changed = await run.step(PLAY, `change ${control.label} while playing`, async () => {
    await changeControl(run, control);
    const { commands } = await savedChange(run, from);
    const set = commands.find(({ op }) => op === 'set') as SetCommand | undefined;
    if (!set) throw new Error('the save holds no new value');
    await until(
      'the change was not in the running game',
      run.waitMs,
      async () => missingChange(await run.game.messages(), set) ?? true,
    );
    return true;
  });
  if (!changed) return;
  await run.step(PLAY, 'Discard takes it back', async () => {
    await press(button(run.panel, 'Discard'));
    await until('the old value was not back', SAVE_MS, async () => same((await run.api.design()).doc, before.doc));
  });
}

async function workTime(run: EditorRun) {
  const { panel, game, page } = run;
  /** Presses a button of the row and waits until the game was told so. */
  const tell = async (name: string, rate: number, step?: number) => {
    const from = (await game.messages()).length;
    await press(button(panel, name));
    await until(`the game was not told after ${name}`, SAVE_MS, async () => {
      const told = editorTime(await game.messages(), from);
      return (told?.rate === rate && told.step === step) || `it was told ${JSON.stringify(told)}`;
    });
  };
  await run.step(PLAY, 'pause, step and slow down the game', async () => {
    await tell('Pause', 0);
    /* What was on its way when it stopped is over by then. */
    await page.waitForTimeout(STILL_MS);
    const still = await game.text();
    await page.waitForTimeout(STILL_MS);
    if ((await game.text()) !== still) throw new Error('the game went on while it was paused');
    await tell('One step', 0, 1);
    await press(button(panel, 'Half speed'));
    await tell('Go on', 0.5);
    const from = (await game.messages()).length;
    await backToEdit(run);
    await until(
      'the game stayed slow after Edit',
      SAVE_MS,
      async () => editorTime(await game.messages(), from)?.rate === 1,
    );
    if (still === undefined)
      throw new NotCovered('it worked, but the game says nothing that shows whether it stood still');
  });
}

async function takeBack(run: EditorRun, before: { doc: unknown }, from: number) {
  await restoreDesign(run, before, from);
  /* A fight and its switches live in the page alone: a fresh editor has none. */
  await openEditor(run);
}
