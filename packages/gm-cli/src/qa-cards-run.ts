import { expectedParts, probeCardPart, staleCards, storedCardArt, type CardPart } from './qa-cards-check.js';
import { watchTransfer, type QaTransfer } from './qa-transfer.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launchWebkit']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

/*
 * The app gives each games request 10 s from when it sends it (apps/web/src/lib/api/deadline.ts). The live list is held
 * at most this long after that request arrives, so the app always gets it before it gives up and shows its retry line
 * (#3504). Counting from the request, not the reload, keeps a slow reload from using up the look (#3511).
 */
const RELEASE_MS = 7_000;

export type CardsRun = {
  /** The live games list body the app gets after the reload. */
  body: string;
  games: Array<Record<string, unknown>>;
  loadMs: number;
  holdMs: number;
};

export type CardsResult = {
  parts: CardPart[];
  /** Why the cached cards could not be looked at before the live list was released; null when they were. */
  inconclusive: string | null;
  transfer: QaTransfer;
};

/** Opens /all on `app`, revisits it from the cached list, and samples every card's art; the page must be at 390x844. */
export async function runCardsCheck(page: Page, app: string, run: CardsRun): Promise<CardsResult> {
  const readTransfer = watchTransfer(page.context());
  const { body, games, loadMs, holdMs } = run;
  const expected = expectedParts(games);
  const parts: CardPart[] = [];
  // The first visit lists the cards as cached before their variants existed; the reload then shows that cached list
  // until the live one arrives.
  let served = JSON.stringify(staleCards(games));
  let held: Promise<void> = Promise.resolve();
  let sent = () => {};
  await page.route('**/api/v1/games', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    sent();
    await held;
    return route.fulfill({ status: 200, contentType: 'application/json', body: served });
  });
  const shown = (gameId: string, part: 'cover' | 'logo') =>
    page.evaluate(probeCardPart, [gameId, part] as [string, 'cover' | 'logo']);
  await page.goto(`${app}/all`, { timeout: loadMs });
  await page.waitForSelector('[data-game-id]', { timeout: loadMs }).catch(() => undefined);
  for (const { gameId, part } of expected) {
    await page
      .locator(`[data-game-id="${gameId}"]`)
      .scrollIntoViewIfNeeded({ timeout: 5_000 })
      .catch(() => undefined);
    for (const end = Date.now() + 10_000; Date.now() < end; await page.waitForTimeout(200))
      if ((await shown(gameId, part)) === 'shown') break;
  }
  // Revisit: the cached cards show first, and the live list is held until they have been looked at.
  served = body;
  let release = () => {};
  held = new Promise((done) => (release = done));
  // Listen from when the new page takes over: the old one can still ask as it goes away, which would start the clock too
  // early (#3652), and the new one asks before any of its scripts is there, maybe before `reload` returns (#4977).
  const requested = new Promise<number>((done) => {
    const listen = (frame: ReturnType<Page['mainFrame']>) => {
      if (frame !== page.mainFrame()) return;
      page.off('framenavigated', listen);
      sent = () => done(Date.now());
    };
    page.on('framenavigated', listen);
  });
  await page.reload({ waitUntil: 'commit', timeout: loadMs });
  const { first, inconclusive } = await cachedLook(page, expected, requested, loadMs, shown);
  // From here each new image takes as long as a phone on 4G, so a card that blanks while art changes shows it.
  await page.route('**/*', async (route) =>
    route.request().resourceType() === 'image'
      ? new Promise<void>((done) => setTimeout(done, 2_000)).then(() => route.fallback())
      : route.fallback(),
  );
  release();
  for (const part of first) {
    if (part.state === 'shown') part.shownAt = 0;
    else if (part.cached) part.cached = 'missing';
  }
  parts.push(...first);
  await sample(page, first, loadMs, holdMs, shown);
  // Then every other card, scrolled into view one at a time: its art has to show, then stay for the hold.
  const checked = new Set(first.map((part) => `${part.gameId} ${part.part}`));
  for (const gameId of [...new Set(expected.map((part) => part.gameId))]) {
    const mine = expected
      .filter((part) => part.gameId === gameId && !checked.has(`${part.gameId} ${part.part}`))
      .map((part): CardPart => ({ ...part, shownAt: null, lostAt: null, state: 'missing' }));
    if (!mine.length) continue;
    parts.push(...mine);
    await page
      .locator(`[data-game-id="${gameId}"]`)
      .scrollIntoViewIfNeeded({ timeout: 5_000 })
      .catch(() => undefined);
    await sample(page, mine, loadMs, holdMs, shown);
  }
  return { parts, inconclusive, transfer: await readTransfer() };
}

/*
 * After the reload, reads the cached cards on screen until every one the stored list names art for shows it, or until
 * RELEASE_MS after the app asked for the live list. The stored list keeps no signed media URLs (#3075), so only art it
 * still names can show before the live list. Each step waits on the page, never on a clock started before the reload.
 */
async function cachedLook(
  page: Page,
  expected: ReturnType<typeof expectedParts>,
  requested: Promise<number>,
  loadMs: number,
  shown: (gameId: string, part: 'cover' | 'logo') => Promise<string>,
): Promise<{ first: CardPart[]; inconclusive: string | null }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sentAt = await Promise.race([requested, new Promise<null>((done) => (timer = setTimeout(done, loadMs, null)))]);
  clearTimeout(timer);
  if (sentAt === null)
    return { first: [], inconclusive: `the app did not ask for the games list within ${loadMs / 1000} s` };
  const releaseBy = sentAt + RELEASE_MS;
  await page.waitForSelector('[data-game-id]', { timeout: Math.max(1, releaseBy - Date.now()) }).catch(() => undefined);
  const stored = await page.evaluate(storedCardArt).then(
    (named) => new Set(named),
    () => null,
  );
  let first: CardPart[];
  for (;;) {
    first = [];
    // One read of every card on screen: a per-card locator would wait for cards the cached list does not draw.
    const onScreen = new Set(
      await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-game-id]')]
          .filter((cell) => {
            const box = cell.getBoundingClientRect();
            return box.height > 0 && box.top < 844 && box.bottom > 0;
          })
          .map((cell) => cell.dataset.gameId),
      ),
    );
    for (const item of expected) {
      if (onScreen.has(item.gameId))
        first.push({
          ...item,
          shownAt: null,
          lostAt: null,
          state: await shown(item.gameId, item.part),
          ...(stored?.has(`${item.gameId} ${item.part}`) ? { cached: 'shown' as const } : {}),
        });
    }
    // An empty read is not done: the cached cards may not be laid out yet.
    const looked = first.length > 0 || !expected.length;
    if ((looked && first.every((part) => !part.cached || part.state === 'shown')) || Date.now() >= releaseBy) break;
    await page.waitForTimeout(200);
  }
  if (stored === null) return { first, inconclusive: 'the stored games list could not be read after the reload' };
  if (!first.length && expected.length)
    return { first, inconclusive: `no cached card was on screen ${RELEASE_MS / 1000} s after the games request` };
  return { first, inconclusive: null };
}

/* Samples until every part has shown and kept its art for the hold, or one has not shown within the load time. */
async function sample(
  page: Page,
  parts: CardPart[],
  loadMs: number,
  holdMs: number,
  shown: (gameId: string, part: 'cover' | 'logo') => Promise<string>,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < loadMs + holdMs) {
    const now = Date.now() - start;
    for (const part of parts) {
      const state = await shown(part.gameId, part.part);
      if (part.lostAt === null) part.state = state;
      if (state === 'shown') part.shownAt ??= now;
      else if (part.shownAt !== null) part.lostAt ??= now - part.shownAt;
    }
    if (parts.some((part) => part.shownAt === null) && now > loadMs) break;
    if (parts.every((part) => part.shownAt !== null && now - part.shownAt >= holdMs)) break;
    await page.waitForTimeout(100);
  }
}
