type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Awaited<ReturnType<Browser['newContext']>>['newPage']>>;

const timeout = { timeout: 60_000 };

export async function chooseGame(page: Page, origin: string, still: (name: string) => Promise<void>) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });
  async function select(name: string, next: string) {
    await button(name).click(timeout);
    await button('Next').scrollIntoViewIfNeeded(timeout);
    await button('Next').click(timeout);
    await heading(next).waitFor(timeout);
  }
  await page.goto(`${origin}/all`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const newGame = button('New game');
  const closeGame = button('Close game');
  // The library can open its first game's spotlight automatically on a wide viewport.
  await newGame.or(closeGame).first().waitFor(timeout);
  if (await closeGame.isVisible()) await closeGame.click(timeout);
  await newGame.click(timeout);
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
  await page.getByRole('button', { name: /^Music, \d+ assets$/u }).click(timeout);
  await page.getByRole('button', { name: /^Chiptune, \d+ assets$/u }).click(timeout);
  const tracks = page.locator('.asset-browser-track');
  const firstTrack = tracks.getByRole('button', { name: /^Select /u, pressed: false }).first();
  await firstTrack.click(timeout);
  await button('Allow the selection').click(timeout);
  await tracks
    .getByRole('button', { name: /^Review .+, thumbs up$/u })
    .first()
    .waitFor(timeout);
  await still('sound-pick');
  await button('Next').click(timeout);
  await heading('Logo').waitFor(timeout);
  await still('logo');
  // The default logo request can finish in the background while the creator talks.
  await page.getByRole('button', { name: /^(Next|Continue without choosing)$/u }).click(timeout);
  await heading('Talk it through').waitFor(timeout);
  await still('talk');
}
