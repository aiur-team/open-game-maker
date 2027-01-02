import { chatSendPath } from './qa-chat-surfaces.js';
import type { EditorPlace } from './qa-editor-plan.js';
import { NotCovered, openEditor, press, until, type EditorRun } from './qa-editor-run.js';
import { changeSavePlay, openPlace, readyToEdit } from './qa-editor-walk.js';

const CATALOGUE_MS = 30_000;

/** Opens the catalogue for the first sound slot of the game and waits for something to choose. */
async function openCatalogue(run: EditorRun, place: EditorPlace) {
  const { page, panel } = run;
  const [control] = place.controls.filter(({ widget }) => widget.kind === 'asset');
  await readyToEdit(run);
  await openPlace(run, place);
  const slot = panel.getByRole('region', { name: control!.label, exact: true });
  const add = slot.getByRole('button', { name: 'Add from the catalogue', exact: true });
  await add.waitFor({ timeout: CATALOGUE_MS }).catch(() => {
    throw new NotCovered('this version of the editor has no sound slots that open the catalogue');
  });
  await press(add);
  const sheet = page.locator('[data-editor-asset-overlay]').getByRole('region').first();
  await sheet.waitFor({ timeout: 10_000 });
  /* The circle that selects a track. One that was just turned down can't go in the slot. */
  const track = sheet
    .locator('.asset-browser-track .asset-browser-review-circle[aria-checked="false"]:not([data-vote="avoid"])')
    .first();
  await until('the catalogue showed nothing to choose', CATALOGUE_MS, async () => {
    if (await track.isVisible()) return true;
    const said = sheet.getByRole('alert').or(sheet.getByRole('status')).first();
    /* "Loading" can be gone between seeing it and reading it. */
    const text = (await said.isVisible()) ? await said.innerText({ timeout: 1_000 }).catch(() => '') : '';
    return text.slice(0, 120) || false;
  });
  return { control: control!, sheet, track };
}

/** The list opens with what is in the slot selected, and an action would go to all of it. */
async function clearSelection(sheet: Awaited<ReturnType<typeof openCatalogue>>['sheet']) {
  const clear = sheet.getByRole('button', { name: 'Clear the selection' });
  if (await clear.isVisible()) await press(clear);
}

export async function pickFromCatalogue(run: EditorRun, places: readonly EditorPlace[]): Promise<void> {
  const place = places.find(({ kind }) => kind === 'sound');
  if (!place) {
    for (const step of ['pick from the catalogue', 'rate an asset'])
      run.add({
        place: 'Catalogue',
        step,
        status: 'not covered',
        reason: 'this game has no sound slot, and the check opens the catalogue only from one',
      });
    return;
  }
  let open: Awaited<ReturnType<typeof openCatalogue>> | undefined;
  await run.step('Catalogue', 'open from a slot', async () => {
    open = await openCatalogue(run, place);
  });
  if (!open) {
    for (const step of ['pick from the catalogue', 'rate an asset'])
      run.add({ place: 'Catalogue', step, status: 'not covered', reason: 'the catalogue did not open' });
    await openEditor(run).catch(() => undefined);
    return;
  }
  const { control, sheet, track } = open;
  await rateAsset(run, open);
  const label = await sheet.getAttribute('aria-label');
  await changeSavePlay(
    run,
    'Catalogue',
    `${control.label} by a catalogue pick`,
    async () => {
      await clearSelection(sheet);
      await press(track);
      await press(
        sheet.getByRole('group', { name: 'Asset selection' }).getByRole('button', { name: label!, exact: true }),
      );
    },
    control.default,
  );
}

type Decisions = { assets: { id: string; state: string }[] };

/** Turns one asset down, checks that the server has it, and gives the asset the rating it had. */
async function rateAsset(run: EditorRun, { sheet, track }: Awaited<ReturnType<typeof openCatalogue>>): Promise<void> {
  const { page, api } = run;
  const path = `/api/v1/games/${run.gameId}/assets/allowlist`;
  const stateOf = async (id: string) =>
    ((await api.call('GET', `/assets/decisions?id=${encodeURIComponent(id)}`)) as Decisions).assets[0]?.state;
  let id: string | undefined;
  let state = 'not-yet';
  await run.step('Catalogue', 'rate an asset', async () => {
    /* `track` is the first song that is not selected, so clearing can make it another one. */
    await clearSelection(sheet);
    state = (await track.getAttribute('data-vote').catch(() => null)) === 'want' ? 'allowed' : 'not-yet';
    await press(track);
    const bar = sheet.getByRole('group', { name: 'Asset selection' });
    const down = bar.getByRole('button', { name: 'Thumbs down on the selection', exact: true });
    if (!(await down.isVisible()))
      throw new NotCovered('the catalogue of a slot has no rating buttons in this version');
    await press(down);
    const sent = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.startsWith(path),
      { timeout: 20_000 },
    );
    sent.catch(() => undefined);
    await press(bar.getByRole('button', { name: 'Apply to the selection', exact: true }));
    const response = await sent;
    id = (response.request().postDataJSON() as { ids?: string[] }).ids?.[0];
    if (!response.ok()) throw new Error(`the rating was refused with HTTP ${response.status()}`);
    const now = id && (await stateOf(id));
    if (now !== 'disliked') throw new Error(`the server still has this asset as ${now}`);
  });
  const rated = id;
  if (!rated) return;
  await run.step(
    'Catalogue',
    'the old rating is back',
    async () => {
      await api.call('PATCH', '/assets/decisions', { ids: [rated], state });
      if ((await stateOf(rated)) !== state) throw new Error(`the server does not have ${rated} as ${state} again`);
    },
    false,
  );
}

/** Types into the chat and folds it. The message goes out only when it was asked for: an answer costs energy. */
export async function checkChat(run: EditorRun): Promise<void> {
  const { page, prompt } = run;
  const input = page.locator('#edit-chat').getByRole('textbox').first();
  const text = prompt ?? 'Editor check: nobody sends this';
  await run.step('Chat', 'write a message', async () => {
    await readyToEdit(run);
    await input.click({ timeout: 10_000 });
    await input.fill(text);
    if ((await input.inputValue()) !== text) throw new Error('the chat did not keep the text');
    await until(
      'Send was not ready',
      10_000,
      async () => await page.locator('#edit-chat').getByRole('button', { name: /^Send/u }).first().isEnabled(),
    );
  });
  run.add({
    place: 'Chat',
    step: 'talk',
    status: 'not covered',
    reason: 'a call spends money; gm qa voice-e2e checks it',
  });
  if (prompt === undefined) {
    await input.fill('').catch(() => undefined);
    run.add({
      place: 'Chat',
      step: 'send the message',
      status: 'not covered',
      reason: 'an answer spends energy; give --send-chat to send one',
    });
  } else await sendMessage(run, prompt);
  await run.step('Chat', 'fold it away again', async () => {
    const fold = page.locator('#edit-chat').getByRole('button', { name: /^(Minimise|Close the chat|Back)/u });
    if (await fold.first().isVisible()) await press(fold.first());
    await until('the open chat still lies over the editor', 10_000, async () => run.panel.first().isVisible());
  });
}

async function sendMessage(run: EditorRun, text: string): Promise<void> {
  const { page, guard } = run;
  await run.step('Chat', 'send the message', async () => {
    const path = chatSendPath({ surface: 'editor', gameId: run.gameId });
    const sent = page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === path,
      { timeout: 30_000 },
    );
    sent.catch(() => undefined);
    guard.chat.arm();
    await press(page.locator('#edit-chat').getByRole('button', { name: /^Send/u }).first());
    const response = await sent.catch(() => {
      throw new Error(
        [...guard.costly].length
          ? `the chat asked for ${[...guard.costly].join(', ')} instead`
          : 'no message left the chat',
      );
    });
    if (!response.ok()) throw new Error(`the message was refused with HTTP ${response.status()}`);
    await page.locator('#edit-chat').getByText(text).first().waitFor({ timeout: 20_000 });
  });
}

/** Back from a page over the editor returns to the same running game; Back in the editor leaves it. */
export async function checkBack(run: EditorRun): Promise<void> {
  const { page, game, gameId } = run;
  await run.step('Back', 'from Resources to the same running game', async () => {
    await readyToEdit(run);
    const before = await game.run();
    const link = page.getByRole('link', { name: /^Minerals/u }).first();
    if (!(await link.isVisible())) throw new NotCovered('this version of the editor has no way to Resources');
    await press(link);
    await until('Resources did not open', 15_000, async () => new URL(page.url()).pathname.endsWith('/resources'));
    await press(
      page
        .getByRole('button', { name: 'Back', exact: true })
        .or(page.getByRole('link', { name: 'Back', exact: true }))
        .first(),
    );
    await until(
      'Back did not return to the editor',
      15_000,
      async () => new URL(page.url()).pathname === `/g/${gameId}` && (await run.board.isVisible()),
    );
    if ((await game.run()) !== before) throw new Error('the game started over');
  });
  await run.step('Back', 'from the editor to the games', async () => {
    await readyToEdit(run);
    await press(
      run.board
        .getByRole('button', { name: 'Games', exact: true })
        .or(run.board.getByRole('link', { name: 'Games', exact: true }))
        .first(),
    );
    await until(
      'the editor stayed open',
      15_000,
      async () => !new URL(page.url()).pathname.startsWith(`/g/${gameId}`) || page.url(),
    );
  });
}
