import { mediaFailures, openReviewItem, settleMedia } from './qa-review-checks.js';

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

/** Visit the same choice viewer a creator uses, including clips and sounds kept outside the collapsed grid. */
async function inspectOptions(
  page: Page,
  card: Locator,
  expected: number,
  capture?: (letter: string) => Promise<void>,
) {
  const choices = card.locator('.cell');
  if ((await choices.count()) !== expected) throw new Error(`the review does not show ${expected} options`);
  const media = new Set<string>();
  for (let index = 0; index < expected; index++) {
    const letter = String.fromCharCode(65 + index);
    const option = choices.nth(index);
    await option.getByRole('button', { name: new RegExp(`^Open ${letter}:`) }).click();
    const viewer = page.locator('.review-viewer-root');
    await viewer.waitFor();
    await settleMedia(viewer);
    const problems = await mediaFailures(viewer, `option ${letter}`);
    if (problems.length) throw new Error(problems.join('; '));
    const types = await viewer
      .locator('img, video, audio')
      .evaluateAll((elements) => elements.map(({ tagName }) => tagName));
    if (!types.length) throw new Error(`option ${letter} has no media`);
    types.forEach((type) => media.add(type));
    for (const name of [`${letter}, thumbs up`, `${letter}, thumbs down`, 'Needs changes']) {
      if (!(await viewer.getByRole('button', { name, exact: true }).isVisible()))
        throw new Error(`option ${letter} has no ${name} control`);
    }
    await capture?.(letter);
    await viewer.getByRole('button', { name: 'Close' }).click();
  }
  for (const type of ['IMG', 'VIDEO', 'AUDIO']) {
    if (!media.has(type)) throw new Error(`the review has no ${type.toLowerCase()} media`);
  }
}

export async function sharedReviewSteps({ card, page, expected, roundNote, pickNote, capture, sendCommand }: Options) {
  await capture('round');
  await inspectOptions(page, card, 3);
  // A note on its own requests changes to the round and keeps the fixture's exact note.
  await card.getByRole('textbox', { name: 'Review note' }).fill(roundNote);
  await card.getByRole('button', { name: 'Send review' }).click();
  await card.getByRole('button', { name: 'Send review' }).waitFor({ state: 'hidden' });
  await capture('round-sent');
  const command = await openReviewItem(page, ['QA review', 'QA: which one?']);
  await capture('command');
  await inspectOptions(page, command, expected, (letter) => capture(`command-${letter.toLowerCase()}`));
  await command.getByRole('button', { name: 'B, thumbs up' }).click();
  await command.getByRole('textbox', { name: 'Review note' }).fill(pickNote);
  await sendCommand(command.getByRole('button', { name: 'Send review' }));
}
