import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { compareWithBoard, openBoards, type Boards } from './qa-editor-boards.js';
import { checkBack, checkChat, pickFromCatalogue } from './qa-editor-extras.js';
import {
  countRows,
  editorManifest,
  editorPlaces,
  editorReport,
  same,
  type EditorRow,
  type EditorSize,
} from './qa-editor-plan.js';
import {
  editorRun,
  keepBefore,
  landed,
  openEditor,
  plainReason,
  type EditorRun,
  type EditorTarget,
} from './qa-editor-run.js';
import { walkPlace } from './qa-editor-walk.js';

export type EditorCheck = Omit<EditorTarget, 'browser'> & {
  sizes: readonly EditorSize[];
  /** Where the approved boards are. */
  root: string;
  /** Only the places whose name starts with this. The catalogue, the chat and Back are places too. */
  only?: string;
};

/** Walks the whole editor of one game at every size and answers with a row for each step. */
export async function checkEditor(browser: EditorTarget['browser'], check: EditorCheck) {
  await mkdir(check.out, { recursive: true, mode: 0o700 });
  const rows: EditorRow[] = [];
  let title = check.gameId;
  const boards = await openBoards(check.root, browser);
  try {
    for (const size of check.sizes) {
      const run = await editorRun({ ...check, browser }, size);
      const stop = takeBackOnStop(run);
      try {
        title = (await walkSize(run, boards, check.only)) ?? title;
      } finally {
        stop();
        await run.context.close().catch(() => undefined);
        rows.push(...run.rows);
        await writeFile(join(check.out, 'report.md'), editorReport(title, rows));
        await writeFile(
          join(check.out, 'editor.json'),
          `${JSON.stringify({ game: check.gameId, title, ...countRows(rows), rows }, null, 2)}\n`,
        );
      }
    }
  } finally {
    await boards?.close();
  }
  return { title, rows, ...countRows(rows) };
}

async function walkSize(run: EditorRun, boards: Boards | undefined, only?: string): Promise<string | undefined> {
  const before = await run.api.design();
  keepBefore(run.out, run.gameId, before);
  const manifest = await run.step('Editor', 'open', async () => {
    await openEditor(run);
    return editorManifest((await run.game.ready())?.manifest);
  });
  if (!manifest) return undefined;
  await requireShell(run);
  const all = editorPlaces(manifest.categories, manifest.controls);
  const asked = (label: string) => !only || label.toLowerCase().startsWith(only.toLowerCase());
  const places = all.filter(({ label }) => asked(label));
  const extras = Object.entries({
    Catalogue: () => pickFromCatalogue(run, all),
    Chat: () => checkChat(run),
    Back: () => checkBack(run),
  }).filter(([name]) => asked(name));
  if (all.length === 0 || places.length + extras.length === 0)
    run.add({
      place: 'Editor',
      step: 'walk its categories',
      status: 'failed',
      reason: all.length ? `the game has no place called ${only}` : 'the game declares no categories',
    });
  try {
    for (const place of places)
      await attempt(run, place.label, () =>
        walkPlace(run, place, () => compareWithBoard(run, boards, manifest.title, place)),
      );
    for (const [name, check] of extras) await attempt(run, name, check);
    if (only) run.add({ place: 'Editor', step: 'everything else', status: 'not covered', reason: `--only ${only}` });
    run.add({
      place: 'Editor',
      step: 'Save as default and Publish',
      status: 'not covered',
      reason: 'both change the game for its players; the check never presses them',
    });
  } finally {
    await leftAsFound(run, before);
  }
  return manifest.title;
}

/** A step whose own tidying up failed is a failure of the check, and the next screen still gets its turn. */
async function attempt(run: EditorRun, place: string, act: () => Promise<void>) {
  try {
    await act();
  } catch (error) {
    run.add({
      place,
      step: 'finish',
      status: 'failed',
      reason: plainReason(error),
    });
  }
}

/** While a game's screens are not all built, only the preview switch shows the new editor for it. */
async function requireShell(run: EditorRun) {
  const shown = () =>
    run.board.waitFor({ timeout: 8_000 }).then(
      () => true,
      () => false,
    );
  if (await shown()) return;
  const reason =
    'players still get the old editor for this game; the check turned the preview switch on in its own browser';
  await run.page.evaluate(() => localStorage.setItem('ogm.editor.shell', 'preview'));
  await openEditor(run);
  if (await shown())
    run.add({ place: 'Editor', step: 'new editor without the preview switch', status: 'not covered', reason });
  else
    run.add({
      place: 'Editor',
      step: 'new editor',
      status: 'failed',
      reason: 'the app opened the old editor, also with the preview switch',
    });
}

async function leftAsFound(run: EditorRun, before: { doc: unknown }) {
  await run.step(
    'Editor',
    'the game is left as it was',
    async () => {
      if (!same((await run.api.design()).doc, before.doc))
        throw new Error('its design differs from before.json in the output folder');
    },
    false,
  );
  const { costly, unknown } = run.guard;
  if (costly.size)
    run.add({
      place: 'Editor',
      step: 'asks for nothing that costs or publishes',
      status: 'failed',
      reason: `stopped ${[...costly].join(', ')}`,
    });
  if (unknown.size)
    run.add({
      place: 'Editor',
      step: 'other writes',
      status: 'not covered',
      reason: `the check stopped ${[...unknown].join(', ')}`,
    });
}

/** Ctrl+C or a time limit in the middle of a step: put the design back first. */
function takeBackOnStop(run: EditorRun) {
  const stop = () => {
    /* The page would save over this, and the requests below need its context: only the page closes first. */
    void run.page
      .close()
      .then(() => run.api.takeBack(landed(run.saves)))
      .catch(() => run.log('could not put the design back; see before.json in the output folder'))
      .finally(() => process.exit(1));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return () => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  };
}
