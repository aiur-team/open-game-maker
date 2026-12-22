import { COMMAND_ROW, mediaFailures, mediaOnScreen, openReviewItem, settleMedia } from './qa-review-checks.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;

type Options = {
  card: Locator;
  page: Page;
  expected: number;
  roundNote: string;
  pickNote: string;
  capture(label: string): Promise<void>;
  sendCommand(send: Locator): Promise<void>;
};

/** What the seeded round and Command show: A a picture, B a clip, C a sound. */
const OPTION_MEDIA = ['img', 'video', 'audio'];

/** Throws unless all media under `root` loaded and can be seen. */
async function requireSeen(root: Locator, where: string) {
  await settleMedia(root);
  const problems = await mediaFailures(root, where);
  const { count, shown } = await root.evaluate(mediaOnScreen);
  if (shown < count) problems.push(`${where} media is not on screen`);
  if (problems.length) throw new Error(problems.join('; '));
}

/** Read the question, then visit each option on the card and in the viewer a creator opens it in. */
export async function inspectOptions(
  page: Page,
  card: Locator,
  question: string,
  expected: number,
  capture?: (letter: string) => Promise<void>,
) {
  await card.getByText(question, { exact: true }).first().waitFor({ timeout: 20_000 });
  const choices = card.locator('.cell');
  if ((await choices.count()) !== expected) throw new Error(`the review does not show ${expected} options`);
  for (let index = 0; index < expected; index++) {
    const letter = String.fromCharCode(65 + index);
    const kind = OPTION_MEDIA[index]!;
    const option = choices.nth(index);
    await option.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
    // A clip or a sound without a picture has its name on the card instead.
    if (kind === 'img' || (await option.locator('img').count()))
      await requireSeen(option, `option ${letter} on the card`);
    await option.getByRole('button', { name: new RegExp(`^Open ${letter}:`) }).click();
    const viewer = page.locator('.review-viewer-root');
    await viewer.waitFor();
    await requireSeen(viewer, `option ${letter}`);
    if (!(await viewer.locator(kind).count())) throw new Error(`option ${letter} does not show its ${kind}`);
    for (const name of [`${letter}, thumbs up`, `${letter}, thumbs down`, 'Needs changes']) {
      if (!(await viewer.getByRole('button', { name, exact: true }).isVisible()))
        throw new Error(`option ${letter} has no ${name} control`);
    }
    await capture?.(letter);
    await viewer.getByRole('button', { name: 'Close' }).click();
  }
}

export async function sharedReviewSteps({ card, page, expected, roundNote, pickNote, capture, sendCommand }: Options) {
  await capture('round');
  await inspectOptions(page, card, 'QA review round', OPTION_MEDIA.length);
  // A note on its own requests changes to the round and keeps the fixture's exact note.
  await card.getByRole('textbox', { name: 'Review note' }).fill(roundNote);
  await card.getByRole('button', { name: 'Send review' }).click();
  await card.getByRole('button', { name: 'Send review' }).waitFor({ state: 'hidden' });
  await capture('round-sent');
  const command = await openReviewItem(page, COMMAND_ROW);
  await capture('command');
  await inspectOptions(page, command, 'QA: which one?', expected, (letter) =>
    capture(`command-${letter.toLowerCase()}`),
  );
  await command.getByRole('button', { name: 'B, thumbs up' }).click();
  await command.getByRole('textbox', { name: 'Review note' }).fill(pickNote);
  await sendCommand(command.getByRole('button', { name: 'Send review' }));
}
