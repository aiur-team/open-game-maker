// The people and the game of live-preview-origins.spec.ts.
import { expect as baseExpect, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';

import { startDirectOriginSystem } from './direct-origin-system';

const expect = baseExpect.configure({ timeout: 30_000 });
export const answer = (json: unknown) => (route: Route) => route.fulfill({ json });
type Stack = Awaited<ReturnType<typeof startDirectOriginSystem>>;
type Who = 'owner' | 'peer' | 'nobody';
export type World = {
  stack: Stack;
  game: { gameId: string; buildId: string };
  /** The build of ticket 77's preview. */
  previewBuild: string;
  /** Hashes of a review's picture and clip. */
  media: { still: string; clip: string };
  /** Servers that a new device gets no answer from. */
  cutOff: Map<string, 'refused' | 'silent'>;
  newContext(who: Who): Promise<BrowserContext>;
};

async function signIn(page: Page, stack: Stack, email: string) {
  const sent = stack.system.outbox().length;
  /* With Google on, only an invitation shows the email form. Tell the page that Google is off to get it. */
  await page.route('**/auth/providers', answer({ providers: ['magic-link', 'passkey'] }));
  await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const link = stack.system.outbox()[sent]?.text.match(/https?:\/\/\S+/u)?.[0];
  if (!link) throw new Error('No email link in the test outbox');
  await page.goto(link, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Not now' }).click();
  const name = page.getByRole('heading', { name: 'Your name' });
  await expect(name).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Test player');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(name).toHaveCount(0);
}

export async function seedWorld(stack: Stack, browser: Browser): Promise<Omit<World, 'cutOff'>> {
  const people: Partial<Record<Who, Awaited<ReturnType<BrowserContext['storageState']>>>> = {};
  const newContext = async (who: Who) => {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      viewport: { width: 390, height: 844 },
      storageState: people[who],
    });
    /* A control that is gone fails its own step. Without a limit it would hold the whole setup for ten minutes. */
    context.setDefaultTimeout(60_000);
    return context;
  };
  for (const [who, email] of [
    ['owner', 'player@example.test'],
    ['peer', 'peer@example.test'],
  ] as const) {
    const context = await newContext(who);
    await signIn(await context.newPage(), stack, email);
    people[who] = await context.storageState();
    await context.close();
  }
  stack.system.setAccountRole('peer@example.test', 'player');
  const game = await stack.publishGame();
  await stack.uploadGame();
  stack.system.setInstanceOwner();
  /* The iPhone check has its own tests. Here every card may play. */
  stack.system.setPlayCheck('pass');
  const { buildId: previewBuild } = await stack.system.seedPreview('77');
  const media = await stack.system.seedRound('77', { id: previewBuild });
  await stack.system.seedRound('78');
  await stack.system.seedRound('publish', { id: game.buildId, scenario: 'yard' });
  stack.system.seedLive('79');
  stack.system.makePrivate();
  return { stack, game, previewBuild, media, newContext };
}
