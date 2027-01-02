import { mediaFailures, mediaOnScreen, reviewStep, settleMedia } from './qa-review-checks.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;

type Options = {
  page: Page;
  expected: number;
  roundNote: string;
  pickNote: string;
  capture(label: string): Promise<void>;
  sendCommand(send: Locator): Promise<void>;
};

/** What the seeded round and Command show: A a picture, B a clip, C a sound. */
const OPTION_MEDIA = ['img', 'video', 'audio'];

export const ROUND_QUESTION = 'QA review round';
export const COMMAND_QUESTION = 'QA: which one?';

/** The review card that asks `question`, on a page that shows a game's reviews one below the other. */
async function reviewCard(page: Page, question: string, timeout = 20_000): Promise<Locator> {
  const card = page.locator('[data-review-card]').filter({ has: page.getByText(question, { exact: true }) });
  await reviewStep(`wait for review card ${question}`, () => card.waitFor({ timeout }));
  return card;
}

/**
 * Open the game's own review page by its id. The QA game is a test game: no list names it, the owner's included, but
 * whoever may review it can still open it by id (#3005).
 */
export async function openGameReviews(page: Page, origin: string, gameId: string, timeout?: number): Promise<void> {
  await page.goto(`${origin}/${encodeURIComponent(gameId)}/review`, { waitUntil: 'load', timeout: 60_000 });
  await reviewCard(page, ROUND_QUESTION, timeout);
  await reviewCard(page, COMMAND_QUESTION, timeout);
}

/** How long opened media may take to show. */
const SHOWN_TIMEOUT_MS = 3_000;

/** Throws unless all media under `root` loaded and can be seen. */
async function requireSeen(root: Locator, where: string) {
  await settleMedia(root);
  const problems = await mediaFailures(root, where);
  // The viewer fades in, so its media is drawn a few frames after it opens.
  const until = Date.now() + SHOWN_TIMEOUT_MS;
  let seen = await root.evaluate(mediaOnScreen);
  while (seen.shown < seen.count && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    seen = await root.evaluate(mediaOnScreen);
  }
  if (seen.shown < seen.count) problems.push(`${where} media is not on screen`);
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

export async function sharedReviewSteps({ page, expected, roundNote, pickNote, capture, sendCommand }: Options) {
  const card = await reviewCard(page, ROUND_QUESTION);
  await capture('round');
  await inspectOptions(page, card, ROUND_QUESTION, OPTION_MEDIA.length);
  // A note on its own requests changes to the round and keeps the fixture's exact note.
  await card.getByRole('textbox', { name: 'Review note' }).fill(roundNote);
  await card.getByRole('button', { name: 'Send review' }).click();
  await card.getByRole('button', { name: 'Send review' }).waitFor({ state: 'hidden' });
  await capture('round-sent');
  const command = await reviewCard(page, COMMAND_QUESTION);
  await command.scrollIntoViewIfNeeded();
  await capture('command');
  await inspectOptions(page, command, COMMAND_QUESTION, expected, (letter) =>
    capture(`command-${letter.toLowerCase()}`),
  );
  await command.getByRole('button', { name: 'B, thumbs up' }).click();
  await command.getByRole('textbox', { name: 'Review note' }).fill(pickNote);
  await sendCommand(command.getByRole('button', { name: 'Send review' }));
}
