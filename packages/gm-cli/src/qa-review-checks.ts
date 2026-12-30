type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;
type Locator = ReturnType<Page['locator']>;

// The production E2E runs on a busy NUC and a click that opens ticket details can schedule navigation while the host
// is under load. Keep this longer than ordinary hit-target waits so the test reports a real interaction failure.
export const SLOW_HOST_ACTION_TIMEOUT_MS = 60_000;
// Saving a full-resolution browser frame can take longer than Playwright's 30s default while review media is active.
export const QA_SCREENSHOT_TIMEOUT_MS = 90_000;

/** Capture evidence without failing a healthy viewport solely because the host is busy encoding its screenshot. */
export async function captureQaStill(page: Page, path: string, timeout = QA_SCREENSHOT_TIMEOUT_MS): Promise<void> {
  await page.screenshot({ path, timeout });
}

export class ReviewStepFailed extends Error {}

export async function reviewStep<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ReviewStepFailed) throw error;
    throw new ReviewStepFailed(`${name}: ${(error as Error).message}`, { cause: error });
  }
}

// What Kevin sees, checked the way he would see it (#863): every picture drew, every clip can play, every sound has a
// length. A check that passed on a screen of broken images (#859 on prod d5d08305e) is worse than none.

/** How long a clip may take to reach a playable frame, and a sound to learn its length. */
export const MEDIA_TIMEOUT_MS = 10_000;

type MediaState = { tag: string; name: string; ok: boolean; detail: string };

// Runs in the page: each <img>, <video> and <audio> under the root, named by its label or file, and whether it loaded.
function mediaStates(root: Element): MediaState[] {
  return [...root.querySelectorAll<HTMLImageElement | HTMLMediaElement>('img, video, audio')].map((element) => {
    const tag = element.tagName.toLowerCase();
    const src = element.getAttribute('src') ?? '';
    const label = element.getAttribute('alt') || element.getAttribute('aria-label');
    const name = `<${tag}${label ? ` "${label}"` : ''}${src ? ` ${src.split(/[?#]/u)[0]!.split('/').pop()}` : ' no src'}>`;
    if (element instanceof HTMLImageElement) {
      const ok = element.complete && element.naturalWidth > 0;
      return { tag, name, ok, detail: ok ? '' : `naturalWidth ${element.naturalWidth}` };
    }
    if (element instanceof HTMLVideoElement) {
      // A looping clip drops to readyState 1 for a few ms each time it seeks back to its start (#875), so a clip that
      // has played a frame and has no error counts as loaded.
      const ok = element.error === null && (element.readyState >= 2 || element.played.length > 0);
      return { tag, name, ok, detail: ok ? '' : `readyState ${element.readyState}` };
    }
    const ok = element.duration > 0;
    return { tag, name, ok, detail: ok ? '' : `duration ${element.duration}` };
  });
}

/** Open the menu. Sideways on a phone an opened game covers it, as on its board, so that game is closed first. */
async function openMenu(page: Page, timeout: number) {
  const menu = page.locator('button[aria-label="Menu"]');
  const close = page.getByRole('button', { name: 'Close game' });
  const deadline = Date.now() + timeout;
  await reviewStep('wait for Menu button', () => menu.or(close).filter({ visible: true }).first().waitFor({ timeout }));
  /* A small library opens its game by itself a moment after the page shows, so look again until the menu is open. */
  while ((await menu.getAttribute('aria-expanded')) !== 'true') {
    const left = Math.max(1, deadline - Date.now());
    if (!(await menu.isVisible()) && (await close.isVisible())) await close.click({ timeout: left });
    try {
      await menu.click({ timeout: Math.min(5_000, left) });
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
  }
}

export async function openTicketBuilds(page: Page, timeout = 20_000) {
  await openMenu(page, Math.max(timeout, 60_000));
  await reviewStep('open Activity', () =>
    page.getByRole('button', { name: 'Activity', exact: true }).click({ timeout }),
  );
  await reviewStep('wait for Activity', () => page.getByRole('region', { name: 'Activity' }).waitFor({ timeout }));
}

export async function openRunningTicket(page: Page, title: string, timeout = SLOW_HOST_ACTION_TIMEOUT_MS) {
  const panel = page.getByRole('region', { name: 'Activity' });
  const row = panel.getByRole('button', { name: new RegExp(`^${title}`, 'u') });
  await row.click({ timeout });
  await row.locator('..').getByRole('button', { name: 'Details', exact: true }).click({ timeout });
}

export async function openClosedTicket(page: Page, title: string, timeout = 20_000) {
  await page
    .getByRole('region', { name: 'Activity' })
    .getByRole('button', { name: 'Completed', exact: true })
    .click({ timeout });
  await page
    .getByRole('dialog', { name: 'Completed' })
    .getByRole('button', { name: new RegExp(`^${title}`, 'u') })
    .click({ timeout });
}

/**
 * From a task's details to its messages: a tab of the task window on a phone, already beside the details on a desktop.
 * A build deployed before that window opens them with its own Conversation button.
 */
export async function openTaskMessages(dialog: Locator, timeout = 20_000) {
  const messages = dialog.getByRole('button', { name: /^(?:Messages|Conversation)$/u });
  await messages.or(dialog.locator('.tkm-chat')).first().waitFor({ timeout });
  if (await messages.count()) await messages.click({ timeout });
}

/**
 * Open Tasks (the reviews list) from the menu and select an item. The app's PR-CI spec
 * (apps/web/e2e/studio-menu.spec.ts) opens the deck through this same step, so a change to the path fails CI before it
 * reaches the prod E2E (#891).
 */
// Tasks rows: the AppTaskScopes port (.task-open) and the earlier markup, which deployed builds may still serve.
const TASK_ROW = '.task-open:not(.request-past .task-open), .game-menu-rev';

// Support the inline card and the older deployed review dialogue during the rollout.
async function openedReview(page: Page, timeout: number): Promise<Locator> {
  const card = page.locator('[data-review-card]:visible');
  const legacy = page.getByRole('dialog', { name: 'Needs Review' });
  await reviewStep('wait for review card', () => card.or(legacy).first().waitFor({ timeout }));
  return (await card.isVisible()) ? card : legacy;
}

type ReviewTitle = string | readonly string[];

/** The seeded Command's row: its title, or its question on screens that show that. */
export const COMMAND_ROW = ['QA review', 'QA: which one?'] as const;

const titleText = (title: ReviewTitle) =>
  typeof title === 'string'
    ? title
    : new RegExp(`^(?:${title.map((name) => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')})$`, 'u');

/** Select a review row in the grouped reviews list. */
export async function openReviewItem(page: Page, title: ReviewTitle, timeout = 20_000): Promise<Locator> {
  await reviewStep(`select review row ${title}`, () =>
    page
      .getByRole('dialog', { name: 'Tasks' })
      .locator(TASK_ROW)
      .filter({ has: page.getByText(titleText(title), { exact: true }) })
      .click({ timeout }),
  );
  return openedReview(page, timeout);
}

export async function openReviewDeck(
  page: Page,
  timeout = 20_000,
  title?: string,
  expected?: ReviewTitle[],
  activeTitle?: string,
): Promise<Locator> {
  if (activeTitle) {
    await reviewStep('open Activity', () => openTicketBuilds(page, timeout));
    await reviewStep(`wait for active build ${activeTitle}`, () =>
      page
        .getByRole('region', { name: 'Activity' })
        .getByRole('button', { name: new RegExp(`^${activeTitle}`, 'u') })
        .waitFor({ timeout }),
    );
    await page.getByRole('button', { name: 'Close activity' }).click({ timeout });
  }
  const group = page.getByRole('dialog', { name: 'Tasks' });
  if (!(await group.isVisible())) {
    await openMenu(page, Math.max(timeout, SLOW_HOST_ACTION_TIMEOUT_MS));
    await reviewStep('open Requests', () =>
      page.getByRole('button', { name: /^(Tasks|Requests), \d+ open/ }).click({ timeout }),
    );
  }
  const items = group.locator(TASK_ROW);
  if (expected) {
    for (const name of expected)
      await reviewStep(`wait for review row ${name}`, () =>
        group
          .locator(TASK_ROW)
          .filter({ has: page.getByText(titleText(name), { exact: true }) })
          .waitFor({ timeout }),
      );
    if ((await items.count()) !== expected.length) throw new Error('filtered review list has an unexpected item count');
  }
  if (title) return openReviewItem(page, title, timeout);
  await reviewStep('select first review row', () => items.first().click({ timeout }));
  return openedReview(page, timeout);
}

/** Waits up to `timeoutMs` for the media under `root` to load; returns once it has or the time is up. */
export async function settleMedia(root: Locator, timeoutMs = MEDIA_TIMEOUT_MS): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const states = await root.evaluate(mediaStates).catch(() => []);
    if (states.length > 0 && states.every((state) => state.ok)) return;
    if (Date.now() > until) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The media under `root` that did not load, one line each, naming the element (call `settleMedia` first). */
export async function mediaFailures(root: Locator, where: string): Promise<string[]> {
  const states = await root.evaluate(mediaStates);
  if (states.length === 0) return [`${where} shows no media`];
  return states.filter((state) => !state.ok).map((state) => `${where} ${state.name} did not load (${state.detail})`);
}

/**
 * The round's swipe deck: a card that follows a drag, with approve and changes controls beside it. The drag is
 * released short of a vote, so the card springs back unjudged.
 */
export async function swipeDeckFailures(page: Page, dialog: Locator): Promise<string[]> {
  const failures: string[] = [];
  const card = dialog.locator('.worker-review-swipe').first();
  if (!(await card.isVisible())) failures.push('the round has no swipe card');
  else {
    // The card ignores a press on a clip or sound control, so the drag starts on its picture.
    const grip = card.locator('img').first();
    if (await grip.count()) await grip.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
    const box = (await grip.count()) ? await grip.boundingBox() : null;
    if (!box) failures.push('the swipe card has no picture to drag');
    else {
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y, { steps: 4 });
      const moved = await card.evaluate((element) => (element as HTMLElement).style.transform);
      await page.mouse.move(x, y, { steps: 4 });
      await page.mouse.up();
      if (!moved || moved === 'none') failures.push('the swipe card does not follow a drag');
    }
  }
  for (const name of ['Looks good', 'Needs changes'])
    if (!(await dialog.getByRole('button', { name, exact: true }).isVisible()))
      failures.push(`the round has no "${name}" control`);
  return failures;
}

/**
 * How much of the media under `root` the creator can see: drawn, and not transparent, hidden or covered. A choice's own
 * marks, its letter and a clip's play sign, may sit on its picture.
 */
export function mediaOnScreen(root: Element) {
  const all = [...root.querySelectorAll('img, video, audio')];
  const seen = (element: Element) => {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    for (let node: Element | null = element; node && node !== root.parentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return (
      hit !== null && (element === hit || element.contains(hit) || element.closest('.cell')?.contains(hit) === true)
    );
  };
  return { count: all.length, shown: all.filter(seen).length };
}

/**
 * The Command's options: as many on screen as the Command carries, each one showing its media (scrolled to, drawn,
 * not transparent, hidden or covered) and its pick button.
 */
export async function optionFailures(dialog: Locator, expected: number): Promise<string[]> {
  const options = dialog.locator('.worker-review-option');
  const navigation = dialog.getByRole('button', { name: /^View option [A-E]$/u });
  const paged = (await navigation.count()) > 0;
  const count = paged ? await navigation.count() : await options.count();
  const failures = count === expected ? [] : [`the Command shows ${count} of ${expected} options`];
  for (let index = 0; index < count; index += 1) {
    const letter = String.fromCharCode(65 + index);
    if (paged) await navigation.nth(index).click();
    const option = options.nth(paged ? 0 : index);
    if (paged) {
      await settleMedia(option);
      failures.push(...(await mediaFailures(option, `option ${letter}`)));
    }
    await option.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
    const media = await option.evaluate(mediaOnScreen);
    if (media.count === 0) failures.push(`option ${letter} shows no media`);
    else if (media.shown < media.count) failures.push(`option ${letter} media is not on screen`);
    if (!(await option.getByRole('button', { name: new RegExp(`^Pick ${letter}`, 'u') }).isVisible()))
      failures.push(`option ${letter} has no pick button`);
  }
  if (paged && count > 0) await navigation.first().click();
  return failures;
}
