// Throwaway: what WebKit does with a review's clip and with a server it can't reach (#3812). Never merge this file.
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

import { edgeLog, startDirectOriginSystem } from './support/direct-origin-system';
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
  cutOff: Map<string, 'refused' | 'silent' | 'answered'>;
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

/** The game in `place` runs, in a frame on the games' own site. */
async function expectGame(page: Page, place: Page | Locator | FrameLocator, stack: Stack) {
  const frame = place.locator('.review-deck-playable-frame iframe, .game-frame iframe');
  const game = frame.contentFrame().locator('#canvas');
  await expect(game).toHaveText('Bridge fixture', { timeout: 60_000 });
  expect(await game.evaluate(() => [window.location.origin, self.origin])).toEqual([stack.gamesOrigin, 'null']);
  /* Safari keeps no cookie for a site inside another one, so a preview that needs one works only in Chromium. */
  const app = new URL(stack.appOrigin).hostname;
  expect((await page.context().cookies()).filter((cookie) => cookie.domain !== app)).toEqual([]);
}

const UNREACHABLE = 'This only works on the private preview.';
const previewCard = (page: Page) => page.getByRole('region', { name: 'Preview for ticket 77' });
const play = (place: Page | FrameLocator) => place.getByRole('button', { name: 'Play', exact: true }).click();
const naturalWidth = (image: Element) => (image as HTMLImageElement).naturalWidth;
const answer = (json: unknown) => (route: Route) => route.fulfill({ json });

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

process.env.ZZ_LOG = '1';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const print = (title: string, lines: string[]) =>
  console.log(`\nWK ${title}\n${lines.map((line) => `WK ${line}`).join('\n')}`);

for (const late of [0, 4_000])
  test(`WK the clip, pass ${late} ms late`, async ({ world: { stack, media }, device, browserName }) => {
    const page = await device();
    const started = Date.now();
    const log: [number, string][] = [];
    const say = (line: string) => log.push([Date.now(), line]);
    const what = (raw: string) => {
      const { pathname, searchParams } = new URL(raw);
      if (pathname.endsWith('/asset-pass')) return 'PASS';
      if (!pathname.startsWith('/blobs/sha256/')) return '';
      return `${pathname.includes(media.clip.slice(7)) ? 'clip ' : 'still'} pass=${searchParams.has('ogm_pass')}`;
    };
    page.on(
      'request',
      (r) => what(r.url()) && say(`request  ${what(r.url())} range=${r.headers().range ?? '-'} ${r.resourceType()}`),
    );
    page.on(
      'response',
      (r) =>
        what(r.url()) &&
        say(
          `response ${what(r.url())} ${r.status()} ${r.headers()['content-range'] ?? '-'} type=${r.headers()['content-type'] ?? '-'}`,
        ),
    );
    page.on('requestfailed', (r) => what(r.url()) && say(`failed   ${what(r.url())} ${r.failure()?.errorText ?? ''}`));
    page.on('requestfinished', (r) => what(r.url()) && say(`finished ${what(r.url())}`));
    page.on(
      'console',
      (m) =>
        m.type() === 'error' &&
        say(
          `console  ${m
            .text()
            .replace(/ogm_pass=[^&\s"]+/gu, 'ogm_pass=…')
            .slice(0, 260)}`,
        ),
    );
    await page.addInitScript(() => {
      const w = window as unknown as { zz: [number, string][]; zzId: WeakMap<Element, number>; zzCount: number };
      w.zz = [];
      w.zzId = new WeakMap();
      w.zzCount = 0;
      const id = (video: Element) => {
        if (!w.zzId.has(video)) w.zzId.set(video, (w.zzCount += 1));
        return w.zzId.get(video)!;
      };
      const say = (line: string) => w.zz.push([Date.now(), line]);
      const kinds =
        'loadstart loadedmetadata loadeddata canplay canplaythrough play playing pause ended seeking seeked error stalled waiting emptied abort suspend durationchange';
      for (const kind of kinds.split(' '))
        document.addEventListener(
          kind,
          (event) => {
            const v = event.target as HTMLVideoElement;
            if (v.tagName === 'VIDEO')
              say(
                `video ${id(v)} ${kind} t=${v.currentTime.toFixed(2)} ready=${v.readyState}${v.error ? ` error=${v.error.code} ${v.error.message}` : ''}`,
              );
          },
          true,
        );
      new MutationObserver((records) => {
        for (const r of records) {
          const videos = (nodes: NodeList) =>
            [...nodes].flatMap((n) =>
              n instanceof Element ? [...(n.matches('video') ? [n] : []), ...n.querySelectorAll('video')] : [],
            );
          for (const v of videos(r.addedNodes))
            say(
              `video ${id(v)} ADDED pass=${String((v as HTMLVideoElement).src.includes('ogm_pass'))} cors=${String((v as HTMLVideoElement).crossOrigin)}`,
            );
          for (const v of videos(r.removedNodes)) say(`video ${id(v)} REMOVED`);
          if (r.type === 'attributes' && (r.target as Element).matches('video'))
            say(`video ${id(r.target as Element)} NEW ${r.attributeName}`);
        }
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['src', 'crossorigin'],
      });
    });
    if (late)
      await page.route('**/api/v1/artifacts/asset-pass', async (route) => {
        await pause(late);
        await route.continue();
      });
    edgeLog.length = 0;
    await page.goto(`${stack.appOrigin}/test-game/review`);
    const clip = page.getByRole('region', { name: 'Review for ticket 78' }).locator('video');
    await clip.waitFor({ timeout: 60_000 });
    const states: string[] = [];
    const look = async (when: string) =>
      states.push(
        `${when}: ${await page.locator('video').evaluateAll((all) =>
          all
            .map((e) => {
              const v = e as HTMLVideoElement;
              return `[ready=${v.readyState} net=${v.networkState} t=${v.currentTime.toFixed(2)} ${v.paused ? 'paused' : 'running'}${v.seeking ? ' seeking' : ''} size=${v.videoWidth}x${v.videoHeight} played=${v.played.length ? v.played.end(v.played.length - 1).toFixed(2) : '-'} error=${v.error?.code ?? '-'}]`;
            })
            .join(' '),
        )}`,
      );
    for (let n = 0; n < 6; n++) {
      await pause(1_000);
      await look(`before scrolling ${n + 1}s`);
    }
    await clip.scrollIntoViewIfNeeded();
    for (let n = 0; n < 12; n++) {
      await pause(700);
      await look(`on screen ${((n + 1) * 0.7).toFixed(1)}s`);
    }
    const inPage = await page.evaluate(() => (window as unknown as { zz: [number, string][] }).zz);
    const all = [...log, ...edgeLog.map(([at, line]): [number, string] => [at, line]), ...inPage].sort(
      (a, b) => a[0] - b[0],
    );
    const canPlay = await clip.evaluate((v) => (v as HTMLVideoElement).canPlayType('video/mp4; codecs="avc1.42E01E"'));
    print(`${browserName}, pass ${late} ms late, canPlayType=${canPlay || 'no'}`, [
      ...all.slice(0, 120).map(([at, line]) => `${String(at - started).padStart(6)} ${line}`),
      ...(all.length > 120 ? [`… ${all.length - 120} more lines`] : []),
      ...states,
    ]);
  });

test('WK a server that cannot be reached', async ({ world: { stack, cutOff }, device, browserName }) => {
  const lines: string[] = [];
  for (const how of ['reachable', 'answered', 'refused', 'silent'] as const) {
    cutOff.clear();
    if (how !== 'reachable') cutOff.set(new URL(stack.gamesOrigin).hostname, how);
    const page = await device();
    /* A page of the app, before it has asked the games' server for anything. */
    await page.route('**/*', (route) =>
      route.request().url().startsWith(`${stack.appOrigin}/zz`)
        ? route.fulfill({ contentType: 'text/html', body: '<p>zz' })
        : route.continue(),
    );
    await page.goto(`${stack.appOrigin}/zz`);
    const seen = await page.evaluate(async (origin) => {
      const since = performance.now();
      const result = await fetch(`${origin}/healthz`, {
        mode: 'no-cors',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(5_000),
      }).then(
        (response) => `an answer (${response.type})`,
        (error: Error) => `an error (${error.name}: ${error.message})`,
      );
      return `${result} after ${Math.round(performance.now() - since)} ms, onLine=${String(navigator.onLine)} isolated=${String(crossOriginIsolated)}`;
    }, stack.gamesOrigin);
    lines.push(`${how.padEnd(9)}: ${seen}`);
  }
  cutOff.clear();
  print(`${browserName}, asking the games' server`, lines);
});
