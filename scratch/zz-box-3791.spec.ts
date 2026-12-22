// Scratch for #3791, never committed: the message box with one line, several lines, a very long text and chips, in
// every chat that has it. Each picture has its measurements beside it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installNewRoutes } from './fixtures/new-routes';
import { installBuildRoutes, job, openBuildChat } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';
import { installGameApi } from './support/mock-game-api';

const out = process.env.WALK_OUT!;
const only = process.env.WALK_ONLY?.split(',');
const headers = { 'x-ogm-user-id': 'u1' };
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', locale: 'en-US', deviceScaleFactor: 2 });
test.skip(({ isMobile }) => isMobile, 'sets its own viewport');
test.setTimeout(150_000);

const one = 'Make the torches warmer';
const several = [
  'Three things for the cellar:',
  '1. Warmer torches in the first room.',
  '2. The goblin should drop a key when he falls, and the key should glow a little.',
  '3. A longer bridge.',
  '',
  'Keep the music as it is.',
].join('\n');
const long = Array.from({ length: 30 }, (_, index) => `${index + 1}. One more thing for the cellar`).join('\n');

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, headers, json: body as object });
const said = [
  ['Can the goblin look a bit friendlier?', 'Sure. Should he smile, or have rounder eyes?'],
  ['Rounder eyes', 'On it: giving the goblin rounder eyes.'],
  ['And what is behind the locked door?', 'A small store room with two barrels and a chest.'],
];
const turns = said.map(([message, reply], index) => ({
  ...{ seq: index + 1, id: `t${index}`, requestId: `r${index}`, message, reply, proposal: null, jobId: null },
  ...{ sentAt: '2026-12-22T17:00:00.000Z', repliedAt: '2026-12-22T17:00:05.000Z', admissionError: null, stopJobId: null },
  ...{ attachments: [], ticket: null },
}));
const conversation = (page: Page) =>
  page.route('**/api/v1/games/game/conversation/**', (route) =>
    route.request().url().includes('/uploads')
      ? json(route, { id: 'a_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01', kind: 'image', name: 'bridge.png', mime: 'image/png', bytes: 9 }, 201)
      : json(route, { messages: turns, nextAfter: 3, answering: [] }),
  );

type Host = { open(page: Page): Promise<Locator>; after?(page: Page): Promise<void> };
const hosts: Record<string, Host> = {
  editor: {
    async open(page) {
      await openShell(page, 'Goblin Cellar', { routes: async (page) => void (await conversation(page)) });
      await page.locator('#edit-chat aiur-composer textarea').click();
      await expect(page.getByText('Rounder eyes', { exact: true })).toBeVisible();
      return page.locator('#edit-chat aiur-composer');
    },
  },
  /* The bar with the conversation closed: the draft stays in it. */
  bar: {
    async open(page) {
      await openShell(page, 'Goblin Cellar', { routes: async (page) => void (await conversation(page)) });
      return page.locator('#edit-chat aiur-composer');
    },
  },
  play: {
    async open(page) {
      await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
      await installAuthRoutes(page, { signedIn: true });
      await installGameApi(page, undefined, 'Goblin Cellar');
      await conversation(page);
      await page.route('**/api/v1/artifacts/**', () => {});
      await page.goto('/g/game?mode=play&test');
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('button', { name: 'Ask for a change' }).first().click();
      return page.locator('.build-chat-dock aiur-composer');
    },
  },
  dock: {
    async open(page) {
      await installAuthRoutes(page, { signedIn: true });
      await installBuildRoutes(page);
      await page.goto('/all?test');
      await openBuildChat(page);
      return page.locator('#chat-dock-slot aiur-composer');
    },
  },
  /* A task's window over Activity. */
  activity: {
    async open(page) {
      await page.route('**/api/v1/**', (route) => route.fulfill({ json: {} }));
      await installAuthRoutes(page, { signedIn: true });
      await installBuildRoutes(page);
      for (const [list, body] of Object.entries({
        'workers?activity=1': { workers: [] },
        'tickets/completed': { tickets: [] },
        'review-rounds?*': { rounds: [] },
      }))
        await page.route(`**/api/v1/games/*/${list}`, (route) => route.fulfill({ json: body }));
      await page.goto(`/all/activity?game=${job.gameId}`);
      await page.getByRole('button', { name: new RegExp(job.plan.title) }).first().click();
      return page.getByRole('dialog', { name: job.plan.title }).locator('aiur-composer');
    },
  },
  talk: {
    async open(page) {
      await installAuthRoutes(page, { signedIn: true, github: 'kim' });
      await installNewRoutes(page);
      await page.goto('/new?step=talk');
      await expect(page.getByText('Three small islands will make a good first version.')).toBeVisible();
      return page.locator('aiur-composer');
    },
  },
  logo: {
    async open(page) {
      await installAuthRoutes(page, { signedIn: true, github: 'kim' });
      await installNewRoutes(page);
      await page.goto('/new?test&step=logo', { waitUntil: 'domcontentloaded' });
      return page.locator('[data-part="logo-chat"] aiur-composer');
    },
  },
  executor: {
    async open(page) {
      await installAuthRoutes(page, { signedIn: true });
      await page.route('**/api/v1/**', async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/api/v1/me') return json(route, { user: { id: 'u1' }, platformRole: 'admin', capability: 'creator' });
        if (pathname === '/api/v1/me/executor/thread') return json(route, { conversation_id: 'conv', can_send: true });
        if (pathname === '/api/v1/me/executor/thread/messages')
          return json(route, {
            messages: said.flatMap(([message, reply], index) => [
              { id: `pos_${index * 2 + 1}`, pos: index * 2 + 1, role: 'operator', text: message, attachments: [], created_at: '2026-12-22T17:00:00.000Z' },
              { id: `pos_${index * 2 + 2}`, pos: index * 2 + 2, role: 'executor', text: reply, attachments: [], created_at: '2026-12-22T17:00:05.000Z' },
            ]),
            next_after: 6,
            queued: [],
          });
        if (pathname === '/api/v1/me/commands') return json(route, { commands: [], sessions: [] });
        if (pathname === '/api/v1/me/core-commands') return json(route, { commands: [], targets: [] });
        if (pathname === '/api/v1/games') return json(route, { games: [] });
        if (pathname === '/api/v1/jobs') return json(route, { jobs: [] });
        if (pathname === '/api/v1/notifications/stream')
          return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
        if (pathname === '/api/v1/telemetry/client-events') return route.fulfill({ status: 204 });
        return json(route, { error: 'not_mocked' }, 404);
      });
      await page.goto('/all');
      await page.locator('.executor-chat-bar').getByRole('button', { name: 'Open the Executor chat' }).first().press('Enter');
      return page.getByRole('dialog', { name: 'Executor' }).locator('aiur-composer');
    },
  },
};

/** Where the parts are, and whether a finger or a mouse can reach each button at its middle and at its lower edge. */
const measure = (composer: Locator) =>
  composer.evaluate((element) => {
    const root = element.shadowRoot!;
    const input = root.querySelector('textarea')!;
    const rect = (node: Element | null) => {
      const box = node?.getBoundingClientRect();
      return box && box.width ? [box.left, box.top, box.right, box.bottom].map((value) => Math.round(value * 10) / 10) : null;
    };
    const reach = (selector: string) => {
      const node = root.querySelector(selector);
      const box = node?.getBoundingClientRect();
      if (!node || !box?.width) return undefined;
      return [0.5, 0.95].map((down) => {
        const [x, y] = [box.left + box.width / 2, box.top + box.height * down];
        const top = document.elementFromPoint(x, y);
        return top === element ? root.elementFromPoint(x, y)?.closest('button') === node : false;
      });
    };
    const parts = { plus: '[part="attach"]', mic: '[part="mic"]', send: '[part="send"]' };
    const card = root.querySelector('.card')!;
    return {
      window: [innerWidth, innerHeight],
      card: rect(card),
      text: rect(input),
      ...Object.fromEntries(Object.entries(parts).map(([name, selector]) => [name, rect(root.querySelector(selector))])),
      reach: Object.fromEntries(Object.entries(parts).map(([name, selector]) => [name, reach(selector)])),
      scrolls: input.scrollHeight > input.clientHeight + 1 ? [input.scrollHeight, input.clientHeight] : false,
      sideways: document.documentElement.scrollWidth > innerWidth,
    };
  });

const sizes = [
  [390, 844],
  [844, 390],
  [1440, 900],
] as const;
/* The part of the page that stays free above a phone's keyboard, upright and on its side. */
const keyboard = [
  [390, 508],
  [844, 200],
] as const;

async function walk(page: Page, host: string, name: string, texts: Record<string, string>) {
  mkdirSync(out, { recursive: true });
  const composer = await hosts[host]!.open(page);
  await expect(composer).toBeVisible();
  const seen: Record<string, unknown> = {};
  for (const [label, text] of Object.entries(texts)) {
    await composer.locator('textarea').fill(text);
    await page.waitForTimeout(400);
    seen[label] = await measure(composer);
    await page.screenshot({ path: `${out}/${name}-${label}.png` });
    console.log(`${name}-${label} ${JSON.stringify(seen[label])}`);
  }
  writeFileSync(`${out}/${name}.json`, JSON.stringify(seen, null, 1));
  return composer;
}

for (const host of Object.keys(hosts)) {
  for (const [width, height] of [...sizes, ...keyboard]) {
    const name = `${host}-${width}x${height}`;
    test(name, async ({ page }) => {
      test.skip(Boolean(only && !only.includes(host)));
      await page.setViewportSize({ width, height });
      await walk(page, host, name, { one, several, long });
    });
  }
}
for (const theme of ['light', 'prism']) {
  for (const [width, height] of [sizes[0], sizes[2]] as const) {
    const name = `editor-${theme}-${width}x${height}`;
    test(name, async ({ page }) => {
      test.skip(Boolean(only && !only.includes('themes')));
      await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
      await page.setViewportSize({ width, height });
      await walk(page, 'editor', name, { one, several });
    });
  }
}
/* The chats that follow the theme: the editor is dark in every one of them. */
for (const theme of ['light', 'prism']) {
  for (const host of ['executor', 'talk', 'dock']) {
    const name = `${host}-${theme}-390x844`;
    test(name, async ({ page }) => {
      test.skip(Boolean(only && !only.includes('themes')));
      await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
      await page.setViewportSize({ width: 390, height: 844 });
      await walk(page, host, name, { one, several });
    });
  }
}
for (const [width, height] of sizes) {
  const name = `editor-chips-${width}x${height}`;
  test(name, async ({ page }) => {
    test.skip(Boolean(only && !only.includes('chips')));
    await page.setViewportSize({ width, height });
    const composer = await hosts.editor!.open(page);
    const picture = (file: string) => ({ name: file, mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) });
    await composer.locator('input[type="file"]').setInputFiles([picture('bridge.png'), picture('torches-from-the-first-room.png')]);
    await expect(composer.locator('.chip')).toHaveCount(2);
    for (const [label, text] of Object.entries({ one, several, long })) {
      await composer.locator('textarea').fill(text);
      await page.waitForTimeout(400);
      console.log(`${name}-${label} ${JSON.stringify(await measure(composer))}`);
      await page.screenshot({ path: `${out}/${name}-${label}.png` });
    }
  });
}
/* Twice the normal text size: one line is then taller than a button. */
for (const scale of ['1.5', '2']) {
  const name = `editor-text-${scale}-390x844`;
  test(name, async ({ page }) => {
    test.skip(Boolean(only && !only.includes('scale')));
    await page.setViewportSize({ width: 390, height: 844 });
    const composer = await hosts.editor!.open(page);
    await page.evaluate((value) => document.documentElement.style.setProperty('--ogm-text-scale', value), scale);
    for (const [label, text] of Object.entries({ one: 'Warmer', several })) {
      await composer.locator('textarea').fill(text);
      await page.waitForTimeout(400);
      console.log(`${name}-${label} ${JSON.stringify(await measure(composer))}`);
      await page.screenshot({ path: `${out}/${name}-${label}.png` });
    }
  });
}

/* Tagged assets above the text, in the Executor's chat, and alone with the arrow of their own. */
const tiles = ['City of Oldport', 'Town of Elmire', 'CA Inn 01', 'CA Inn 02'].map((title) => ({
  ...{ id: title.toLowerCase().replaceAll(' ', '-'), title, kind: 'map', pack: { id: 'maps', title: 'Maps' } },
  ...{ license: 'CC0-1.0', rights: { uses: ['in-game'], attribution: null }, previews: {}, usedIn: [] },
}));
for (const [width, height] of sizes) {
  const name = `assets-${width}x${height}`;
  test(name, async ({ page }) => {
    test.skip(Boolean(only && !only.includes('assets')));
    await page.setViewportSize({ width, height });
    await page.route('**/api/catalog/style-families', (route) => json(route, []));
    await page.route('**/api/catalog/browser', (route) =>
      json(route, { trail: [], categories: [], packs: {}, assets: tiles, nextCursor: null }),
    );
    const composer = await hosts.executor!.open(page);
    const chat = page.getByRole('dialog', { name: 'Executor' });
    await chat.getByRole('button', { name: 'Add assets', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Add assets' });
    for (const { title } of tiles) await drawer.getByRole('button', { name: `Select ${title}`, exact: true }).click();
    await drawer.getByRole('button', { name: 'Attach to chat' }).click();
    await expect(chat.getByRole('button', { name: 'Send tagged assets' })).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${name}-alone.png` });
    for (const [label, text] of Object.entries({ one, several, long })) {
      await composer.locator('textarea').fill(text);
      await page.waitForTimeout(400);
      console.log(`${name}-${label} ${JSON.stringify(await measure(composer))}`);
      await page.screenshot({ path: `${out}/${name}-${label}.png` });
    }
  });
}
/* Is the box always drawn after it grew? Ten times in the Executor's chat on a computer, each with a picture right away and
   another a second later. Counts the edges of the letters inside the text field. */
test('drawn', async ({ page }) => {
  test.skip(!only?.includes('drawn'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/catalog/style-families', (route) => json(route, []));
  await page.route('**/api/catalog/browser', (route) =>
    json(route, { trail: [], categories: [], packs: {}, assets: tiles, nextCursor: null }),
  );
  const composer = await hosts.executor!.open(page);
  const chat = page.getByRole('dialog', { name: 'Executor' });
  await chat.getByRole('button', { name: 'Add assets', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Add assets' });
  for (const { title } of tiles) await drawer.getByRole('button', { name: `Select ${title}`, exact: true }).click();
  await drawer.getByRole('button', { name: 'Attach to chat' }).click();
  await expect(chat.getByRole('button', { name: 'Send tagged assets' })).toBeVisible();
  const { default: sharp } = await import('sharp');
  const letters = async (file: string) => {
    const box = (await composer.locator('textarea').boundingBox())!;
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height };
    const { data, info } = await sharp(await page.screenshot({ path: file, clip })).greyscale().raw().toBuffer({ resolveWithObject: true });
    let edges = 0;
    for (let at = 1; at < data.length; at += 1) if (at % info.width && Math.abs(data[at]! - data[at - 1]!) > 60) edges += 1;
    return edges;
  };
  const seen: number[][] = [];
  for (let round = 0; round < 10; round += 1) {
    await composer.locator('textarea').fill(one);
    await page.waitForTimeout(300);
    await composer.locator('textarea').fill(several);
    await page.waitForTimeout(400);
    const soon = await letters(`${out}/drawn-${round}-soon.png`);
    await page.waitForTimeout(1000);
    seen.push([soon, await letters(`${out}/drawn-${round}-later.png`)]);
  }
  console.log('drawn', JSON.stringify(seen));
});

/* The editor's smaller box on a phone's side: the arrow for tagged assets beside the box's own buttons. */
test('orb-844x390', async ({ page }) => {
  test.skip(Boolean(only && !only.includes('orb')));
  await page.setViewportSize({ width: 844, height: 390 });
  const composer = await hosts.editor!.open(page);
  const seen = await composer.evaluate((element) => {
    const orb = document.createElement('button');
    orb.slot = 'asset-send';
    orb.className = 'ogm-glass-orb ogm-size-sm';
    element.append(orb);
    element.toggleAttribute('data-asset-tags', true);
    const top = (node: Element) => [node.getBoundingClientRect().top, node.getBoundingClientRect().bottom];
    const root = element.shadowRoot!;
    return { orb: top(orb), plus: top(root.querySelector('[part="attach"]')!), text: top(root.querySelector('textarea')!), card: top(root.querySelector('.card')!) };
  });
  console.log(`orb-844x390 ${JSON.stringify(seen)}`);
});
