// Scratch for #3791, never committed: the message box beside its approved board, ChatComposer.dc.html, state by state
// and at the same size; and the foot of the in-play chat beside AgentChat.dc.html's.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';

import { openChat } from '../../../packages/gm-cli/src/qa-voice-e2e';
import { installAuthRoutes } from './fixtures/auth-routes';
import { installBuildRoutes, openBuildChat } from './support/build-chat-fixtures';
import { openShell } from './support/editor-shell';
import { installApi } from './support/ticket-detail-fixtures';

const out = process.env.BOARD_OUT!;
const build = process.env.BOARD_BUILD!; // before | after
const root = new URL('../../../', import.meta.url).pathname;
const boards = `${root}docs/design/ux-canvas/project/`;
const fonts = `${root}apps/web/design-parity/fonts/`;
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce', locale: 'en-US', deviceScaleFactor: 2 });
test.skip(({ isMobile }) => isMobile, 'sets its own viewport');
test.setTimeout(150_000);

const json = (route: Route, body: unknown) => route.fulfill({ json: body as object });
const types: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', json: 'application/json', ttf: 'font/ttf' };
const file = (route: Route, path: string) =>
  existsSync(path) ? route.fulfill({ body: readFileSync(path), contentType: types[path.split('.').pop()!] ?? 'application/octet-stream' }) : route.fulfill({ status: 404 });

/* Board and app get the same font files. */
async function sameFonts(page: Page) {
  await page.route('https://fonts.googleapis.com/**', (route) => {
    const { pathname } = new URL(route.request().url());
    return pathname.endsWith('.ttf') ? file(route, `${fonts}${pathname.split('/').pop()}`) : file(route, `${fonts}fonts.css`);
  });
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
}
const loaded = (page: Page) =>
  page.evaluate(async () => {
    await Promise.all(['600 16px Nunito', '700 13px Nunito', '600 18px Fredoka'].map((font) => document.fonts.load(font)));
    await document.fonts.ready;
    return [...document.fonts].filter((font) => font.status === 'loaded').map((font) => font.family).join();
  });

async function openBoard(page: Page, name: string, width: number, height: number) {
  await sameFonts(page);
  await page.route('http://boards.test/**', (route) => file(route, boards + decodeURIComponent(new URL(route.request().url()).pathname.slice(1))));
  await page.setViewportSize({ width, height });
  await page.goto(`http://boards.test/${name}.dc.html`);
  await expect(page.locator('.cbox')).toBeVisible();
  console.log(name, 'fonts', await loaded(page));
}

const words = { said: 'Make the forest road bend wider near the camp and put two more torches by the', interim: 'gate' };
const typed = 'Make the bend wider';
const files = ['cellar-map.txt', 'torch-notes.txt'];
/* The box in its chat on a phone: the lowest 240px of the page, with nothing but the box. */
const foot = { x: 0, y: 604, width: 390, height: 240 };
const onlyBoardBox = (page: Page) =>
  page.addStyleTag({ content: 'html, body { background: #0f0e16 !important; } body * { visibility: hidden !important; } .cwrap, .cwrap * { visibility: visible !important; }' });

/* ChatComposer.dc.html as its own page shows it (`wrapStyle`: 390x240, the box at the foot, #0f0e16), with the distances
   of AgentChat.dc.html's `.chat-foot` (10px, 10px, 12px), so the box stands where the app's in-play chat has it. */
test('board', async ({ page }) => {
  test.skip(build !== 'after');
  mkdirSync(out, { recursive: true });
  await openBoard(page, 'ChatComposer', 390, 240);
  await page.addStyleTag({
    content: 'html, body { background: #0f0e16 !important; } .cwrap { box-sizing: border-box; width: 390px; height: 240px; padding: 0 10px 12px; display: flex; flex-direction: column; justify-content: flex-end; background: #0f0e16; }',
  });
  const shot = async (state: string, last?: () => Promise<void>) => {
    await page.mouse.move(5, 5);
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.waitForTimeout(700);
    await last?.();
    await page.screenshot({ path: `${out}/board-${state}.png` });
    console.log('board', state, JSON.stringify(await page.evaluate(() => Object.fromEntries(['.cbox', '.plus', '.in', '.ctext', '.wave', '.mic', '.live', '.send'].map((part) => {
      const node = document.querySelector(part);
      const box = node?.getBoundingClientRect();
      return [part, box && box.width > 1 ? [box.left, box.top + 604, box.right, box.bottom + 604].map((value) => Math.round(value * 10) / 10) : null];
    })))));
  };
  await shot('idle');
  await page.locator('.mic').click();
  await expect(page.locator('.ctext')).toContainText('gate');
  await shot('dictate');
  await page.locator('.mic').click();
  await expect(page.locator('.mic.muted')).toBeVisible();
  await shot('muted');
  await page.locator('.mic').click();
  await page.locator('.live').click();
  await expect(page.locator('.cwrap.live')).toBeVisible();
  await shot('live');
  await page.locator('.plus').click();
  await page.locator('input.in').fill(typed);
  await shot('text');
  /* The chips of ABChat.dc.html in ChatComposer.dc.html's own markup, with a plain tile for each little picture (they come
     from an asset pack). Put in right before the picture is taken: the board draws its rows anew at every change. */
  await shot('chips', () => page.locator('.crow').evaluate((row, names) => {
    const cross = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
    const chips = document.createElement('div');
    chips.className = 'chips';
    chips.innerHTML = names.map((name) => `<span class="chip"><img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'/%3E"><span>${name}</span><button aria-label="Remove">${cross}</button></span>`).join('');
    row.before(chips);
  }, files));
});

for (const [name, width, height] of [
  ['V2CellarArena', 390, 844],
  ['V2CellarArenaLandscape', 844, 390],
  ['V2CellarArenaDesktop', 1440, 900],
] as const) {
  const clip = { x: 0, y: height - 120, width, height: 120 };
  test(`board editor ${width}`, async ({ page }) => {
    test.skip(build !== 'after');
    mkdirSync(out, { recursive: true });
    await openBoard(page, name, width, height);
    await page.locator('input.in').evaluate((input) => ((input as HTMLInputElement).placeholder = 'Message'));
    await onlyBoardBox(page);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/board-editor-${width}x${height}.png`, clip });
  });
  test(`app editor ${width}`, async ({ page }) => {
    mkdirSync(out, { recursive: true });
    await sameFonts(page);
    await page.setViewportSize({ width, height });
    await openShell(page, 'Goblin Cellar', {
      routes: async (page) =>
        void (await page.route('**/api/v1/games/game/conversation/**', (route) => route.fulfill({ headers: { 'x-ogm-user-id': 'u1' }, json: { messages: [], nextAfter: 0, answering: [] } }))),
    });
    const composer = page.locator('#edit-chat aiur-composer');
    await expect(composer.locator('[part="mic"]')).toBeVisible();
    await alone(page);
    await composer.evaluate((element) => element.shadowRoot!.querySelector('textarea')!.setAttribute('placeholder', 'Message'));
    await loaded(page);
    await page.waitForTimeout(700);
    console.log(`place app ${build} editor ${width}x${height}`, JSON.stringify(await place(page, '#edit-chat aiur-composer >>> .card', 'body')));
    await page.screenshot({ path: `${out}/${build}-editor-${width}x${height}.png`, clip });
  });
}

/* A microphone that hears a steady tone, and the two voice services. */
async function voice(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const audio = new AudioContext();
        const tone = audio.createOscillator();
        const destination = audio.createMediaStreamDestination();
        tone.connect(destination);
        tone.start();
        await audio.resume();
        return destination.stream;
      },
    });
  });
  await page.route('**/api/v1/voice/dictation-token', (route) => json(route, { token: 'dictation-token', url: 'wss://dictation.example.test/session' }));
  await page.route('**/api/v1/voice/token', (route) => json(route, { token: 'voice-token', url: 'wss://voice.example.test/session' }));
  await page.routeWebSocket('wss://dictation.example.test/**', (socket) => {
    let heard = false;
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message)) as { type: string };
      if (frame.type === 'audio' && !heard) {
        heard = true;
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: words.said }));
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'partial', text: words.interim }));
      }
      if (frame.type === 'commit') {
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: '' }));
        socket.send(JSON.stringify({ v: 1, type: 'ended' }));
      }
    });
  });
  await page.routeWebSocket('wss://voice.example.test/**', (socket) => {
    let heard = false;
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message)) as { type: string };
      if (frame.type === 'start') socket.send(JSON.stringify({ v: 1, type: 'state', state: 'ready', capabilities: { text: true } }));
      if (frame.type === 'audio' && !heard) {
        heard = true;
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'partial', text: 'Can the torches flicker a bit more, like a real flame' }));
      }
    });
  });
  await page.context().grantPermissions(['microphone']);
}

/* The box alone on the board's ground, and the board's sample wave in place of the microphone's. */
const alone = (page: Page) =>
  page.addStyleTag({
    content: `html, body { background: #0f0e16 !important; } body * { visibility: hidden !important; } aiur-composer { visibility: visible !important; }`,
  });
const wave = (page: Page) =>
  page.locator('aiur-composer').evaluate((element) => {
    const sheet = document.createElement('style');
    sheet.textContent = [8, 18, 12, 22, 10, 16, 7, 14, 9]
      .map((height, index) => `:host(:not([data-mic-muted])) .wave i:nth-last-child(${9 - index}) { height: ${height}px !important; transform: none !important; }`)
      .join('\n');
    element.shadowRoot!.append(sheet);
  });

test('app', async ({ page }) => {
  mkdirSync(out, { recursive: true });
  await sameFonts(page);
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await voice(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/all?test');
  await openBuildChat(page);
  const composer = page.locator('.build-chat-dock aiur-composer');
  await expect(composer.locator('[part="mic"]')).toBeVisible();
  await alone(page);
  await wave(page);
  await composer.evaluate((element) => element.shadowRoot!.querySelector('textarea')!.setAttribute('placeholder', 'Message'));
  console.log(build, 'fonts', await loaded(page));
  const shot = async (state: string) => {
    await page.mouse.move(5, 5);
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${build}-${state}.png`, clip: foot });
    console.log(build, state, JSON.stringify(await composer.evaluate((element) => {
      const root = element.shadowRoot!;
      return Object.fromEntries(['card', 'attach', 'cancel', 'input', 'mic', 'voice', 'send'].map((part) => {
        const node = root.querySelector(`[part="${part}"]`)!;
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return [part, box.width ? [...[box.left, box.top, box.right, box.bottom].map((value) => Math.round(value * 10) / 10), style.borderTopColor, style.backdropFilter, node.querySelector('svg') && getComputedStyle(node.querySelector('svg')!).strokeWidth] : null];
      }));
    })));
  };
  await shot('idle');
  await composer.locator('textarea').fill(typed);
  await shot('text');
  await composer.locator('textarea').fill('Three things for the cellar:\nwarmer torches in the first room\na longer bridge\nkeep the music');
  await shot('several');
  await composer.locator('textarea').fill('');
  await composer.locator('[part="mic"]').click();
  await expect(composer.locator('[part="voice-caption"]')).toContainText('gate');
  await shot('dictate');
  await composer.locator('[part="mic"]').click();
  await expect(composer).toHaveAttribute('data-mic-muted', '');
  await shot('muted');
  await composer.locator('[part="mic"]').click();
  /* The call opens over the whole page; Back to chat leaves its controls in the box. */
  await page.addStyleTag({ content: `[role="dialog"], [role="dialog"] * { visibility: visible !important; }` });
  await composer.getByRole('button', { name: 'Talk live', exact: true }).click();
  const call = page.getByRole('dialog', { name: 'Live voice' });
  await expect(call.getByText('like a real flame').first()).toBeVisible();
  await call.getByRole('button', { name: 'Back to chat' }).click();
  await expect(composer).toHaveAttribute('data-live-call', '');
  await expect(composer).toBeVisible();
  await shot('live');
  await composer.locator('[part="cancel"]').click();
  await expect(composer.locator('[part="attach"]')).toBeVisible();
  await composer.locator('input[type="file"]').setInputFiles(files.map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('Goblin Cellar') })));
  await expect(composer.locator('.chip')).toHaveCount(2);
  await composer.locator('textarea').fill(typed);
  await shot('chips');
});

/* How the box stands in its chats. */
const place = (page: Page, selector: string, frame: string) =>
  page.evaluate(
    ([box, holder]) => {
      const find = (path: string) => {
        const [host, inner] = path.split(' >>> ');
        const node = document.querySelector(host!)!;
        return (inner ? node.shadowRoot!.querySelector(inner)! : node).getBoundingClientRect();
      };
      const [inside, around] = [find(box!), find(holder!)];
      const round = (value: number) => Math.round(value * 10) / 10;
      return { left: round(inside.left - around.left), right: round(around.right - inside.right), bottom: round(around.bottom - inside.bottom), height: round(inside.height) };
    },
    [selector, frame],
  );

for (const [name, width, height] of [
  ['AgentChat', 390, 844],
  ['ChatA', 390, 844],
  ['TicketChat', 390, 844],
  ['V2CellarArena', 390, 844],
  ['V2CellarArenaLandscape', 844, 390],
  ['V2CellarArenaDesktop', 1440, 900],
  ['NewGameChat', 390, 844],
] as const) {
  test(`place ${name}`, async ({ page }) => {
    test.skip(build !== 'after');
    mkdirSync(out, { recursive: true });
    await openBoard(page, name, width, height);
    console.log(`place board ${name} ${width}x${height}`, JSON.stringify(await place(page, '.cbox', '.g')));
    if (name !== 'TicketChat') return;
    await page.locator('input.in').evaluate((input) => ((input as HTMLInputElement).placeholder = 'Message'));
    await page.addStyleTag({ content: 'html, body { background: #0f0e16 !important; } body * { visibility: hidden !important; } .cwrap, .cwrap * { visibility: visible !important; }' });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/board-foot-${name}.png`, clip: foot });
  });
}

/* A task's chat opened from Activity: full screen once #3942 is in. */
test('foot of a task', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installApi(page);
  await sameFonts(page);
  await openChat(page, baseURL!, 'Forest backdrop');
  const composer = page.locator('.job-conversation-models aiur-composer');
  await expect(composer).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/${build}-task.png` });
  console.log(`place app ${build} task 390x844`, JSON.stringify(await place(page, '.job-conversation-models aiur-composer >>> .card', '.job-conversation-models')));
  await alone(page);
  await composer.evaluate((element) => element.shadowRoot!.querySelector('textarea')!.setAttribute('placeholder', 'Message'));
  expect(await loaded(page)).toContain('Nunito');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${build}-foot-TicketChat.png`, clip: foot });
});
