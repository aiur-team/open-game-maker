// Live previews where the app, its files and the games are separate sites, as in production (#3724). Every place that
// shows one must play it on the public address, or say why it can't. CI runs this in Chromium; for WebKit too, from
// apps/web: pnpm exec playwright test --config playwright.tunnel.config.ts live-preview-origins
import type { AddressInfo } from 'node:net';

import {
  expect as baseExpect,
  test as base,
  type Browser,
  type BrowserContext,
  type FrameLocator,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test';

import { startDirectOriginSystem } from './support/direct-origin-system';
import { bounded, startEdgeProxy } from './support/edge-proxy';
import { launchArgs } from './support/gpu';
import { linkedRoundTask } from './support/task-fixtures';

const expect = baseExpect.configure({ timeout: 30_000 });
type Stack = Awaited<ReturnType<typeof startDirectOriginSystem>>;
type Who = 'owner' | 'peer' | 'nobody';
type World = {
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

async function seedWorld(stack: Stack, browser: Browser): Promise<Omit<World, 'cutOff'>> {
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

const test = base.extend<{ device: (who?: Who) => Promise<Page> }, { world: World }>({
  world: [
    async ({ playwright, browserName }, use) => {
      const cutOff: World['cutOff'] = new Map();
      const stack = await startDirectOriginSystem(false, true);
      const proxy = await startEdgeProxy(stack.edgePort, cutOff);
      const browser = await playwright[browserName].launch({
        proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` },
        ...(browserName === 'chromium' ? { args: launchArgs() } : {}),
      });
      try {
        await use({ ...(await seedWorld(stack, browser)), cutOff });
      } finally {
        await bounded('browser.close', browser.close());
        await bounded('proxy.close', new Promise((resolve) => proxy.close(resolve)));
        await bounded('stack.close', stack.close());
      }
    },
    { scope: 'worker', timeout: 600_000 },
  ],
  /** A page on somebody's own phone, with no connection left over from another test. */
  device: async ({ world }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (who = 'owner') => {
      const context = await world.newContext(who);
      contexts.push(context);
      return context.newPage();
    });
    for (const context of contexts) await context.close();
  },
});

/** Cloudflare's copy of the published build (#3324). */
const CLOUDFLARE = 'games.ogm.test';
const cloudflare = (stack: Stack) => `https://${CLOUDFLARE}:${stack.edgePort}`;

/** The game in `place` runs, in a frame on the games' own site or on `origin`. */
async function expectGame(page: Page, place: Page | Locator | FrameLocator, stack: Stack, origin = stack.gamesOrigin) {
  const frame = place.locator('.review-deck-playable-frame iframe, .game-frame iframe');
  const game = frame.contentFrame().locator('#canvas');
  /* If the answer for a list gets lost, the page asks again after 50 seconds. */
  await expect(game).toHaveText('Bridge fixture', { timeout: 90_000 });
  expect(await game.evaluate(() => [window.location.origin, self.origin])).toEqual([origin, 'null']);
  /* Safari keeps no cookie for a site inside another one, so a preview that needs one works only in Chromium. */
  const app = new URL(stack.appOrigin).hostname;
  expect((await page.context().cookies()).filter((cookie) => cookie.domain !== app)).toEqual([]);
}

const UNREACHABLE = 'This only works on the private preview.';
const previewCard = (page: Page) => page.getByRole('region', { name: 'Preview for task 77' });
const publishedCard = (page: Page) => page.getByRole('region', { name: 'Review for task publish' });
const play = (place: Page | Locator | FrameLocator) => place.getByRole('button', { name: 'Play', exact: true }).click();
/** A review's published build plays once its option is opened large. */
async function playPublished(page: Page) {
  await publishedCard(page)
    .getByRole('button', { name: /^Open .: Playable build$/u })
    .click();
  const viewer = page.getByRole('dialog', { name: 'Playable build' });
  await play(viewer);
  const slice = viewer.locator('iframe.review-slice').contentFrame();
  await play(slice);
  return slice;
}
const naturalWidth = (image: Element) => (image as HTMLImageElement).naturalWidth;
/** Seconds of a clip that were really played. In WebKit on Linux, `currentTime` can stay 0 once a short clip starts over. */
const played = (clip: Element) => {
  const parts = (clip as HTMLVideoElement).played;
  return parts.length > 0 ? parts.end(parts.length - 1) : 0;
};
const answer = (json: unknown) => (route: Route) => route.fulfill({ json });

/** A review's clip plays once its option is opened large. */
async function openClip(page: Page) {
  const round = page.getByRole('region', { name: 'Review for task 78' });
  await round.getByRole('button', { name: 'Open B: Option B' }).click();
  return page.getByRole('dialog', { name: 'Option B' }).locator('video');
}

/** The agents' own server isn't part of this stack. It only names the task here; the preview itself is real. */
async function agentsNameTheTask(page: Page, { stack, game }: World) {
  await page.route(
    '**/api/v1/games/*/workers*',
    answer({ workers: [{ ticket: '77', title: 'Forest road', state: 'human-review', percent: 80 }] }),
  );
  await page.route(
    '**/api/v1/games/*/build-activity/build-order',
    answer({ contract: 'aiur.build_order', contract_version: 1, tickets: [], features: [] }),
  );
  await page.route(
    '**/api/v1/games/*/tickets/77/conversation*',
    answer({ workerState: 'running', workerUnavailable: false, messages: [] }),
  );
  const postedAt = '2026-11-13T00:00:00.000Z';
  const task = linkedRoundTask({
    gameId: game.gameId,
    title: 'Test game',
    round: { id: 'round-77', ticket: '77', question: 'Is the lantern ready?', postedAt },
    commandNumber: 77,
    origin: stack.assetOrigin,
  });
  await page.route('**/api/v1/me/tasks', answer({ tasks: [task], incomplete: false }));
}

/** Puts one question in front of the reviewer, with these options. */
const ask = (page: Page, options: unknown[]) =>
  page.route(
    '**/api/v1/games/*/commands',
    answer({
      commands: [
        {
          job_id: null,
          ticket: '91',
          title: 'Which one?',
          command_id: 'c91',
          decision_id: 'd91',
          version: 1,
          question: 'Which one?',
          options,
          blocking: false,
          pick: 'one',
          opened_at: '2026-11-13T00:00:00.000Z',
          review_number: 1,
        },
      ],
    }),
  );

// One stack for the whole file. An embed that stops loading doesn't keep the others from being tried.
test.describe.configure({ mode: 'default', timeout: 180_000 });
test.skip(({ isMobile }) => isMobile, 'One browser per engine covers the separate sites');

test('a preview plays in the review list, behind its picture until then', async ({ world: { stack }, device }) => {
  const page = await device();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`${stack.gamesOrigin}/frame-bootstrap/**`, async (route) => {
    await held;
    await route.continue();
  });
  const answered = [stack.gamesOrigin, stack.assetOrigin].map((origin) => page.waitForResponse(`${origin}/healthz`));
  await page.goto(`${stack.appOrigin}/test-game/review`);
  await play(previewCard(page));
  await Promise.all(answered);
  const cover = previewCard(page).locator('.frame-cover');
  await expect.poll(() => cover.locator('img').evaluate(naturalWidth)).toBeGreaterThan(0);
  await expect(cover.getByRole('status')).toHaveCount(0);
  release();
  await expectGame(page, previewCard(page), stack);
  await expect(cover).toHaveCount(0);
});

test('a preview plays for an admin who does not own the game', async ({ world: { stack }, device }) => {
  stack.system.setAccountRole('peer@example.test', 'admin');
  try {
    const page = await device('peer');
    await page.goto(`${stack.appOrigin}/test-game/review`);
    await play(previewCard(page));
    await expectGame(page, previewCard(page), stack);
  } finally {
    stack.system.setAccountRole('peer@example.test', 'player');
  }
});

test('a preview plays under Requests', async ({ world, device }) => {
  const page = await device();
  await agentsNameTheTask(page, world);
  await page.goto(`${world.stack.appOrigin}/all`);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: /^Requests, .* open$/u }).click();
  await page
    .getByRole('dialog', { name: 'Tasks' })
    .getByRole('button', { name: /task 77/u })
    .click();
  await play(previewCard(page));
  await expectGame(page, previewCard(page), world.stack);
});

test('a preview plays in the chat of its task', async ({ world, device }) => {
  const page = await device();
  await agentsNameTheTask(page, world);
  await page.goto(`${world.stack.appOrigin}/all/activity?game=${world.game.gameId}`);
  await page.getByRole('button', { name: /Forest road/u }).click();
  await expect(page.getByRole('dialog', { name: 'Forest road' })).toBeVisible();
  await play(previewCard(page));
  await expectGame(page, previewCard(page), world.stack);
});

test('a playable option plays in its review card', async ({ world: { stack }, device }) => {
  const page = await device();
  await ask(page, [
    { id: 'slow', label: 'Slow', playable: { scenario: 'speed=slow', seconds: 30 } },
    { id: 'fast', label: 'Fast', playable: { scenario: 'speed=fast', seconds: 30 } },
  ]);
  await page.goto(`${stack.appOrigin}/test-game/review/1`);
  await page.getByRole('button', { name: 'Open A: Slow' }).click();
  await play(page.getByRole('dialog', { name: 'Slow' }));
  await expectGame(page, page, stack, cloudflare(stack));
});

test('a published build plays on its page and inside its review card', async ({ world: { stack, game }, device }) => {
  const page = await device();
  await page.goto(`${stack.appOrigin}/g/${game.gameId}/play?build=${game.buildId}`);
  await play(page);
  await expectGame(page, page, stack, cloudflare(stack));

  await page.goto(`${stack.appOrigin}/test-game/review`);
  await expectGame(page, await playPublished(page), stack, cloudflare(stack));
});

test('a link to one preview and a live build play on their pages', async ({ world, device }) => {
  const { stack, game, previewBuild } = world;
  const page = await device();
  await page.goto(`${stack.appOrigin}/g/${game.gameId}/review-play-test?preview=77&build=${previewBuild}`);
  await play(page);
  await expectGame(page, page, stack);

  await page.goto(`${stack.appOrigin}/live/test-game/79`);
  await expectGame(page, page, stack);
});

test('the pictures and clips of a review load', async ({ world: { stack, media }, device }) => {
  const page = await device();
  await page.goto(`${stack.appOrigin}/test-game/review`);
  const round = page.getByRole('region', { name: 'Review for task 78' });
  await expect.poll(() => round.locator('img').first().evaluate(naturalWidth)).toBeGreaterThan(0);
  const clip = await openClip(page);
  await expect.poll(() => clip.evaluate(played)).toBeGreaterThan(0);
  /* An iPhone asks for a clip in parts, and plays none from a server that sends the whole file each time. Other
     browsers may start with the whole file, so the test asks for a part itself. */
  const source = await clip.evaluate((video: HTMLVideoElement) => video.currentSrc);
  expect(source).toContain(`${stack.assetOrigin}/blobs/sha256/${media.clip.slice(7)}`);
  const part = await page.request.get(source, { headers: { range: 'bytes=0-1' } });
  expect([part.status(), part.headers()['content-range']]).toEqual([206, expect.stringMatching(/^bytes 0-1\/\d+$/u)]);

  const url = `${stack.appOrigin}/blobs/sha256/${media.still.slice(7)}`;
  await ask(
    page,
    ['Torch', 'Lantern', 'Lamp'].map((label) => ({
      id: label.toLowerCase(),
      label,
      media: { url, kind: 'image', width: 64, height: 64 },
    })),
  );
  await page.goto(`${stack.appOrigin}/test-game/review/1`);
  const pictures = page.locator(`img[src*="${media.still.slice(7)}"]`);
  await expect(pictures).not.toHaveCount(0);
  for (const picture of await pictures.all())
    await expect.poll(() => picture.evaluate(naturalWidth)).toBeGreaterThan(0);
});

test('pictures and clips load even when the pass for them comes late', async ({ world: { stack }, device }) => {
  const page = await device();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/artifacts/asset-pass', async (route) => {
    await held;
    await route.continue();
  });
  /* This game never starts, so its picture stays. */
  await page.route(`${stack.gamesOrigin}/frame-bootstrap/**`, () => {});
  const files = `${stack.assetOrigin}/api/v1/artifacts/media/`;
  const asked = page.waitForRequest((request) => request.url().startsWith(files));
  await page.goto(`${stack.appOrigin}/test-game/review`);
  await play(previewCard(page));
  expect((await asked).url()).not.toContain('ogm_pass=');
  release();
  /* A picture that counts as broken makes room for the one of the games' server, for good. */
  const picture = previewCard(page).locator('.frame-cover img');
  await expect.poll(() => picture.evaluate(naturalWidth)).toBeGreaterThan(0);
  expect(await picture.getAttribute('src')).toMatch(new RegExp(`^${files}.*[?&]ogm_pass=`, 'u'));
  const clip = await openClip(page);
  await expect.poll(() => clip.evaluate(played)).toBeGreaterThan(0);
});

for (const [server, how, name] of [
  ['gamesOrigin', 'refused', 'games refuse to answer'],
  ['gamesOrigin', 'silent', 'games never answer'],
  ['assetOrigin', 'refused', 'files refuse to answer'],
] as const)
  test(`a card says why there is no game when the ${name}`, async ({ world: { stack, cutOff }, device }) => {
    cutOff.set(new URL(stack[server]).hostname, how);
    try {
      const page = await device();
      await page.goto(`${stack.appOrigin}/test-game/review`);
      /* The card says it before anyone presses Play. */
      await expect(previewCard(page).getByText(UNREACHABLE)).toBeVisible({ timeout: 20_000 });
      await play(previewCard(page));
      const cover = previewCard(page).locator('.frame-cover');
      /* The frame itself gives up only after 10 to 35 seconds. */
      await expect(cover).toHaveText(UNREACHABLE, { timeout: 5_000 });
      /* Each of the two servers has the still, so losing one leaves it in place. */
      await expect.poll(() => cover.locator('img').evaluate(naturalWidth)).toBeGreaterThan(0);
      /* A published build comes from Cloudflare (#3324). It needs neither of the two, so its card gives no such reason. */
      await expect(publishedCard(page).getByText(UNREACHABLE)).toHaveCount(0);
      await expectGame(page, await playPublished(page), stack, cloudflare(stack));
    } finally {
      cutOff.clear();
    }
  });

for (const [how, name] of [
  ['refused', 'refuses to answer'],
  ['silent', 'never answers'],
] as const)
  test(`a published build comes from the games' own server when Cloudflare ${name}`, async ({ world, device }) => {
    const { stack, cutOff } = world;
    cutOff.set(CLOUDFLARE, how);
    try {
      const page = await device();
      await page.goto(`${stack.appOrigin}/test-game/review`);
      await expectGame(page, await playPublished(page), stack);
    } finally {
      cutOff.clear();
    }
  });

test('someone without access gets no preview and none of its files', async ({ world, device }) => {
  const { stack, game, previewBuild } = world;
  const preview = `${stack.appOrigin}/g/${game.gameId}/review-play-test?preview=77&build=${previewBuild}`;
  const live = `${stack.appOrigin}/live/test-game/79`;
  const owner = await device();
  const files = new Map<string, string>();
  owner.on('response', (response) => {
    const url = new URL(response.url());
    const isPrivate = url.pathname.startsWith('/blobs/') || url.pathname.includes(game.gameId);
    if (!response.ok() || url.origin === stack.appOrigin || !isPrivate) return;
    url.searchParams.delete('ogm_pass');
    files.set(url.href, response.request().method());
  });
  await owner.goto(`${stack.appOrigin}/test-game/review`);
  await play(previewCard(owner));
  await expectGame(owner, previewCard(owner), stack);
  await owner.goto(live);
  await expectGame(owner, owner, stack);
  const paths = [...files.keys()].map((file) => new URL(file).pathname).join('\n');
  for (const part of ['/blobs/sha256/', '/preview-bytes/', '/live-bytes/', '/frame-bootstrap/'])
    expect(paths).toContain(part);

  for (const who of ['peer', 'nobody'] as const) {
    const page = await device(who);
    for (const link of [preview, live]) {
      await page.goto(link);
      const google = page.getByRole('button', { name: 'Continue with Google' });
      await expect(who === 'peer' ? page.getByText('The game did not load.') : google).toBeVisible();
      await expect(page.locator('iframe')).toHaveCount(0);
    }
    /* Their own pass opens their own files, and must not open these. */
    const issued = await page.request.get(`${stack.appOrigin}/api/v1/artifacts/asset-pass`, {
      headers: { 'sec-fetch-site': 'same-origin' },
    });
    expect(issued.ok()).toBe(who === 'peer');
    const pass = issued.ok() ? ((await issued.json()) as { pass: string }).pass : '';
    for (const [file, method] of files)
      for (const headers of [{}, { range: 'bytes=0-1' }]) {
        const url = new URL(file);
        if (pass) url.searchParams.set('ogm_pass', pass);
        const response = await page.request.fetch(url.href, { method, headers });
        expect([400, 401, 403, 404], `${who} ${method} ${file}`).toContain(response.status());
      }
  }
});
