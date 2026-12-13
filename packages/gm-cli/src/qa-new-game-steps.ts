type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

// Distinct, deliberately artificial messages are also canaries for the GitHub privacy check.
export const QA_TURNS = [
  'Make a small game about exploring a quiet forest, finding a hidden lantern and helping an owl. Recommend one scope. qa-private-canary-one',
  'I agree to your recommended scope. Please finish the scope so we can build it. qa-private-canary-two',
] as const;

export type CreatedGame = { id: string; ok: boolean; status: number };

type CreationPath = '/api/v1/games' | '/api/v1/jobs';
type CreationBody = { id?: unknown; details?: { gameId?: unknown }; jobId?: unknown };
type CreationReceipt = {
  at: number;
  status: number;
  ok: boolean;
  id: unknown;
};

/** Exercise the actual creator UI; the caller owns recording, verification and cleanup. */
export async function newGameSteps(
  page: Page,
  origin: string,
  still: (name: string) => Promise<void>,
  created: (game: CreatedGame) => void | Promise<void>,
): Promise<{ gameId: string; requestId: string; finishedAt: number }> {
  const timeout = { timeout: 60_000 };
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });
  async function select(name: string, next: string) {
    await button(name).click(timeout);
    await button('Next').scrollIntoViewIfNeeded(timeout);
    await button('Next').click(timeout);
    await heading(next).waitFor(timeout);
  }
  await page.goto(`${origin}/all`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await button('New game').click(timeout);
  await heading('Genre').waitFor(timeout);
  await still('genre');
  await select('Adventure', 'Vibe');
  await still('vibe');
  await select('Cozy', 'Look');
  await still('art');
  await button('Pixel art').click(timeout);
  await button('Kenney 1-Bit').waitFor(timeout);
  await still('style-sets');
  await button('Kenney 1-Bit').click(timeout);
  await button('Select Kenney 1-Bit').waitFor(timeout);
  await still('style-detail');
  await button('Select Kenney 1-Bit').click(timeout);
  await button('Next').scrollIntoViewIfNeeded(timeout);
  await button('Next').click(timeout);
  await heading('World').waitFor(timeout);
  await still('world');
  await select('Forest', 'Players');
  await still('players');
  await select('Solo', 'Assets');
  await still('adjust');
  await button('Skip').click(timeout);
  await heading('Start with').waitFor(timeout);
  await still('summary');
  await button('Next').click(timeout);
  await heading('Fonts').waitFor(timeout);
  await still('fonts');
  // The compact landscape Fonts header keeps just the Next action.
  const fontsSkip = button('Skip');
  await ((await fontsSkip.isVisible()) ? fontsSkip : button('Next')).click(timeout);
  await heading('Sound').waitFor(timeout);
  await still('sound');
  await button('Skip').click(timeout);
  await heading('Talk it through').waitFor(timeout);
  await still('talk');
  const composer = page.getByRole('textbox', { name: 'Type or talk', exact: true });
  const builder = page.locator('.talk-log .ogm-message-agent');
  const send = async (turn: string) => {
    await composer.fill(turn, timeout);
    await button('Send').click(timeout);
  };
  await builder.first().waitFor({ timeout: 180_000 });
  const before = await builder.count();
  await send(QA_TURNS[0]);
  await builder.nth(before).waitFor(timeout);
  await send(QA_TURNS[1]);

  // The final assistant reply can consist solely of the agreed scope.
  const finish = button('Make the plan');
  await page.waitForFunction(
    () => {
      const buttons = Array.from(document.querySelectorAll('button'));
      return buttons.some((item) => item.textContent?.trim() === 'Make the plan' && !item.disabled);
    },
    undefined,
    { timeout: 180_000 },
  );
  await still('conversation');
  const receipts = new Map<string, CreationReceipt | Error>();
  const pattern = /\/api\/v1\/(games|jobs)$/u;
  const handler: Parameters<Page['route']>[1] = async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const path = new URL(route.request().url()).pathname;
    const isGame = path === '/api/v1/games';
    const response = await route.fetch(timeout);
    const at = Date.now();
    const body = (await response.json().catch(() => undefined)) as CreationBody | undefined;
    const ok = response.ok();
    const status = response.status();
    const id = isGame ? (ok ? body?.id : body?.details?.gameId) : body?.jobId;
    if (isGame && typeof id === 'string') {
      try {
        // The browser can admit the job as soon as this response arrives.
        await created({ id, ok, status });
      } catch (error) {
        receipts.set(
          path,
          error instanceof Error ? error : new Error('could not record the created game', { cause: error }),
        );
        await route.fulfill({ status: 500 });
        return;
      }
    }
    receipts.set(path, { at, status, ok, id });
    await route.fulfill({ response });
  };
  const waitForPost = async (path: CreationPath) => {
    if (!receipts.has(path)) {
      await page.waitForResponse(
        (response) => new URL(response.url()).pathname === path && response.request().method() === 'POST',
        timeout,
      );
    }
    const receipt = receipts.get(path);
    if (!receipt) throw new Error(`could not read the response from ${path}`);
    if (receipt instanceof Error) throw receipt;
    return receipt;
  };
  await page.route(pattern, handler);
  try {
    const [game] = await Promise.all([waitForPost('/api/v1/games'), finish.click(timeout)]);
    const { id } = game;
    if (typeof id !== 'string') throw new Error(`game creation returned ${game.status} without a game ID`);
    if (!game.ok) throw new Error(`game creation returned ${game.status}`);

    const job = await waitForPost('/api/v1/jobs');
    if (!job.ok) throw new Error(`Make the plan returned ${job.status}`);
    if (typeof job.id !== 'string') throw new Error('Make the plan returned no request ID');
    await page.waitForURL((url) => url.pathname === '/all' && url.searchParams.get('spotlight') === id, timeout);
    await still('library');
    return { gameId: id, requestId: job.id, finishedAt: job.at };
  } finally {
    await page.unroute(pattern, handler);
  }
}
