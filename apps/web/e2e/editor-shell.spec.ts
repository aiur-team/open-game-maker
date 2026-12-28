import { expect, test, type Locator, type Page } from '@playwright/test';

import { gamesResources } from './fixtures/energy';
import { openShell } from './support/editor-shell';
import { gameFrame } from './support/visibility';

// Editor v2's frame (#3013) over a running game, at the three sizes of its boards.
const portrait = { width: 390, height: 844 };
const landscape = { width: 844, height: 390 };
const desktop = { width: 1440, height: 900 };

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
test.skip(({ isMobile }) => isMobile, 'each test sets its own viewport');

for (const size of [portrait, landscape, desktop]) {
  test(`at most three navs, clear of the chat and the menu at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openShell(page, 'Goblin Cellar');
    expect(await page.locator('.game-stage').boundingBox()).toEqual({ x: 0, y: 0, ...size });
    const tiles = page.getByRole('navigation', { name: 'Categories' }).locator('.ctile');
    await expect
      .poll(() =>
        tiles.locator('img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth > 0)),
      )
      .toEqual([true, true]);
    for (const tile of await tiles.all()) {
      await tile.click();
      await expectClear(page, size);
    }
    await tiles.first().click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('switch', { name: 'Snap' })).toBeVisible();
    await expectClear(page, size);
    await tiles.first().click();
    await fold(page);
    await expectClear(page, size);
  });
}

for (const size of [portrait, landscape, desktop]) {
  for (const design of ['with its design', 'without its design']) {
    test(`Scenes opens its list in the editor, clear of Back, ${design} at ${size.width}x${size.height} (#3658)`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const listed = { rev: 1, author: 'agent:12', updatedAt: '2026-12-21T12:00:00.000Z' };
      const pool = { agents: {}, fields: {}, inPool: false, checked: false };
      const scenes = ['cellar', 'crypt', 'kitchen', 'yard', 'tower'].map((id) => ({ id, ...listed, ...pool }));
      const failed = { status: 500, json: { error: 'internal' } };
      await openShell(page, 'Goblin Cellar', {
        routes: async () => {
          await page.route('**/api/v1/games/game/editor/scenes', (route) => route.fulfill({ json: { scenes } }));
          if (design === 'without its design')
            await page.route('**/api/v1/games/game/builds/*/design', (route) => route.fulfill(failed));
        },
      });
      await showGameBack(page);
      await page.getByRole('button', { name: 'Map', exact: true }).click();
      if (size === portrait) await page.getByRole('button', { name: /show the tools$/ }).click();
      const crypt = page.getByRole('region', { name: 'Draft scenes' }).getByRole('button', { name: /^Crypt/ });
      await page.getByRole('button', { name: 'Floors & walls', exact: true }).click();
      await expect(crypt).toBeHidden();
      await expectClear(page, size);
      await page.getByRole('button', { name: 'Scenes', exact: true }).click();
      await expect(crypt).toBeVisible();
      await expect(page.locator('.scene-strip')).toHaveCount(0);
      await expectClear(page, size);
      await crypt.click();
      await expect(page).toHaveURL(/\/g\/game\?mode=edit.*scene=crypt/);
      await expect(page.locator('.ogm-board.ev')).toBeVisible();
    });
  }

  for (const { close, ...job } of [
    { close: 'Minimise', aiurIssueNumber: null },
    { close: 'Back', aiurIssueNumber: 57 },
  ]) {
    test(`the open chat holds its ${close}, clear of the messages, at ${size.width}x${size.height} (#3659, #3662)`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await openShell(page, 'Goblin Cellar', { routes: () => converse(page, job) });
      const chat = page.locator('#edit-chat');
      const log = chat.getByRole('log');
      await chat.locator('aiur-composer textarea').click();
      await expect(log.getByText('Message 23')).toBeVisible();
      await expectClear(page, size);

      /* On the right, in the panel's place, or across an upright phone. */
      const button = chat.getByRole('button', { name: close, exact: true });
      const [sheet, on] = [(await chat.boundingBox())!, (await button.boundingBox())!];
      expect(sheet.width).toBe(size === portrait ? size.width : 420);
      /* ABChat.dc.html: .chat-sheet starts 250px down. */
      if (size === portrait && job.aiurIssueNumber === null) expect(sheet.y).toBe(250);
      expect(sheet.x + sheet.width).toBeGreaterThanOrEqual(size.width - 16);
      expect(on.x).toBeGreaterThanOrEqual(sheet.x);
      expect(on.y).toBeGreaterThanOrEqual(sheet.y);
      expect(on.x + on.width).toBeLessThanOrEqual(sheet.x + sheet.width);
      const composer = (await chat.locator('aiur-composer').boundingBox())!;
      expect(composer.y + composer.height, 'the field ends the chat').toBeGreaterThan(sheet.y + sheet.height - 24);

      await log.evaluate((node) => (node.scrollTop = 150));
      const head = (await chat.locator('.chat-head, .ticket-chat-tabs').boundingBox())!;
      expect((await log.boundingBox())!.y, 'the messages end under the header').toBeGreaterThanOrEqual(
        head.y + head.height,
      );
      const title = chat.locator('.chat-head, .ticket-chat-header').getByRole('heading');
      await expect(title).toHaveText(job.aiurIssueNumber === null ? 'Goblin Cellar' : task);
      expect((await title.boundingBox())!.width, 'room for the name').toBeGreaterThanOrEqual(200);
      expect(await contrast(log.getByText('4-games.png'))).toBeGreaterThanOrEqual(4.5);

      await button.click();
      await expect(chat).toHaveClass(/library-composer/);
      await expectClear(page, size);
    });
  }
}

// Kevin, 2026-12-22 (#3913): "pin message chats to the bottom in all contexts". His account also has the Executor chat,
// and its bar stood under this one and took 80px from the game.
test('the message bar is the only one, at the bottom, for someone who also has the Executor chat', async ({ page }) => {
  await page.setViewportSize(portrait);
  /* The app asks for these messages once it knows of the Executor chat, so its bar would be there by then. */
  const known = page.waitForResponse('**/api/v1/me/executor/thread/messages?*');
  await openShell(page, 'Goblin Cellar', {
    routes: async () => {
      await page.route('**/api/v1/me/executor/thread', (route) => route.fulfill({ json: {} }));
      await page.route('**/api/v1/me/executor/thread/messages?*', (route) =>
        route.fulfill({ json: { messages: [], queued: [], next_after: 0 } }),
      );
    },
  });
  await known;
  await expect(page.locator('.executor-chat-bar')).toHaveCount(0);
  const bar = page.locator('#edit-chat aiur-composer');
  /* The room under the box is the boards' own: V2CellarArena, V2CellarArenaLandscape and V2CellarArenaDesktop. */
  for (const [size, room] of [
    [portrait, 14],
    [landscape, 10],
    [desktop, 16],
  ] as const) {
    await page.setViewportSize(size);
    await expect.poll(() => page.locator('.game-stage').boundingBox()).toEqual({ x: 0, y: 0, ...size });
    await expect.poll(() => bar.evaluate((node) => innerHeight - node.getBoundingClientRect().bottom)).toBe(room);
  }
  /* The Executor chat itself stays within reach, in the editor's menu. It takes the keyboard, so Escape closes it, and
     gives it back. */
  const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
  await menuButton.click();
  const menu = page.locator('.mf-panel:visible');
  await menu.getByRole('button', { name: 'More' }).click();
  await menu.getByRole('button', { name: 'Ask', exact: true }).click();
  const thread = page.locator('.executor-thread');
  await expect(thread.getByRole('textbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(thread).toHaveCount(0);
  await expect(menuButton).toBeFocused();
});

test('a message bar that is off says why in full on a phone (#3791)', async ({ page }) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar', {
    /* The mock knows the main version only, so another one gets its answers. */
    routes: () =>
      page.route('**/api/v1/games/game/branches/other/**', (route) =>
        route.fallback({ url: route.request().url().replace('/branches/other/', '/branches/main/') }),
      ),
  });
  await page.goto('/g/game?mode=edit&v=other&test');
  const field = page.locator('#edit-chat aiur-composer textarea');
  await expect(field).toHaveAttribute('placeholder', 'Agent edits are only available on the main version.');
  await expect(field).toBeDisabled();
  const cut = await field.evaluate((node: HTMLTextAreaElement) => {
    const room = node.clientHeight;
    node.value = node.placeholder;
    return node.scrollHeight - room;
  });
  expect(cut, 'pixels missing for the whole sentence').toBe(0);
});

for (const size of [{ width: 1280, height: 720 }, desktop]) {
  test(`a picked thing’s settings leave the cards in view at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openShell(page, 'Goblin Cellar');
    const panel = page.locator('[data-editor-nav="right"]');
    const settings = Array.from({ length: 20 }, (_, index) => `<button class="gb">Setting ${index + 1}</button>`);
    /* No tool of the frame itself picks a thing, so this adds what PanelNav.tsx draws for one, with more than fits. */
    await panel.evaluate(
      (element, set) =>
        element.insertAdjacentHTML(
          'beforeend',
          `<div class="sect"><div class="hd"><span class="h3">Goblin Brute</span></div>
            <div class="scr"><div class="set">${set}</div></div></div>`,
        ),
      settings.join(''),
    );
    const [card, title] = [panel.getByRole('button', { name: 'Goblin Scout' }), panel.locator('.sect .h3')];
    for (const name of ['Setting 20', 'Setting 1']) {
      const setting = panel.getByRole('button', { name, exact: true });
      await setting.scrollIntoViewIfNeeded();
      for (const part of [card, title, setting]) await expect(part).toBeInViewport({ ratio: 1 });
      await expectClear(page, size);
    }
  });
}

test('the most categories and chips a game can have stay clear of each other on small screens', async ({ page }) => {
  const controls = Array.from({ length: 20 }, (_, index) => ({
    ...{ id: `fixture.c${index}`, label: `Control ${index + 1}`, scope: 'global', path: `/globals/fixture.c${index}` },
    ...{ widget: { kind: 'slider', min: 0, max: 10 }, default: 1 },
  }));
  const subcategories = Array.from({ length: 12 }, (_, index) => ({
    ...{ id: `chip${index}`, label: `Chip ${index + 1}`, kind: 'controls', controls: controls.map(({ id }) => id) },
  }));
  const editorCategories = Array.from({ length: 6 }, (_, index) => ({
    ...{ id: `category${index}`, label: `Category ${index + 1}`, icon: 'sliders', canvas: 'arena', subcategories },
  }));
  await openShell(page, 'Goblin Cellar', { manifest: { editorCategories, controls } });
  const back = await showGameBack(page);
  const panel = page.locator('[data-editor-nav="bottom"], [data-editor-nav="right"]');
  await expect(panel.getByRole('slider', { name: 'Control 1', exact: true })).toBeEnabled();
  for (const [width, height] of [
    [375, 667],
    [360, 640],
    [667, 375],
    [740, 360],
    [1024, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (let state = 0; state < 2; state++) {
      await back.click({ trial: true });
      await expectClear(page, { width, height });
      await page.getByRole('button', { name: /the tools$/ }).click();
    }
    await panel.getByRole('button', { name: 'Collapse the panel' }).click();
    await expectClear(page, { width, height });
    await panel.getByRole('button', { name: 'Chip 12', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Collapse the panel' })).toBeVisible();
    await page.getByRole('button', { name: 'Category 6', exact: true }).click();
    await page.getByRole('button', { name: 'Category 1', exact: true }).click();
  }
});

test('folded navs stay folded after a reload, at that screen size only', async ({ page }) => {
  await page.setViewportSize(landscape);
  await openShell(page, 'Goblin Cellar');
  await fold(page);
  await page.reload();
  for (const name of ['Show the categories', 'Select tool, show the tools', 'Show the panel'])
    await expect(page.getByRole('button', { name })).toBeVisible();
  await page.setViewportSize(desktop);
  for (const name of folds) await expect(page.getByRole('button', { name })).toBeVisible();
});

test('the message bar is the conversation itself: its draft stays while the chat opens and folds and the game plays', async ({
  page,
}) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar');
  const running = await instance(page);
  await page.route('**/api/v1/jobs', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 500, json: { error: 'internal' } })
      : route.fallback(),
  );
  const field = page.locator('#edit-chat aiur-composer textarea');
  const minimise = page.getByRole('button', { name: 'Minimise' });
  await field.click();
  await expect(minimise).toBeVisible();
  await expect(field).toBeFocused();
  await field.fill('Make the goblins faster');
  await minimise.click();
  await expect(minimise).toBeHidden();
  await expect(field).toHaveValue('Make the goblins faster');
  await expectClear(page, portrait);

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(navs(page)).toHaveCount(0);
  await expect(page.locator('.ev').getByRole('link', { name: /^Minerals/ })).toBeVisible();
  await expect(field).toHaveValue('Make the goblins faster');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(navs(page)).toHaveCount(3);

  await field.press('Enter');
  await expect(page.locator('#edit-chat [role="alert"]')).toHaveText('Message not sent.');
  await expect(field).toHaveValue('Make the goblins faster');
  expect(await instance(page), 'the same game kept running').toBe(running);
});

test('looks the same in every theme', async ({ page }) => {
  await page.setViewportSize(desktop);
  await openShell(page, 'Goblin Cellar');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reset layout' })).toBeVisible();
  const colours = () =>
    page.locator('.edit-workspace').evaluate((workspace) =>
      [...workspace.querySelectorAll('.ev *, #edit-chat, #edit-chat *')].map((element) => {
        const { color, backgroundColor, backgroundImage, borderTopColor } = getComputedStyle(element);
        return [element.className.toString(), color, backgroundColor, backgroundImage, borderTopColor].join(' | ');
      }),
    );
  const dark = await colours();
  for (const theme of ['light', 'prism']) {
    await page.evaluate((name) => void (document.documentElement.dataset.ogmTheme = name), theme);
    await expect.poll(colours, theme).toEqual(dark);
  }
});

/* The app asks every 30 seconds whether the account may still edit. */
test('checks without an answer cost no change on its way and no half-written message (#3656)', async ({ page }) => {
  await page.setViewportSize(desktop);
  await page.clock.install();
  let answerSaves = () => {};
  const slow = new Promise<void>((resolve) => (answerSaves = resolve));
  const api = await openShell(page, 'Goblin Cellar', {
    routes: () =>
      page.route('**/api/v1/games/game/branches/main/transactions', async (route) => {
        if (route.request().method() === 'POST') await slow;
        await route.fallback();
      }),
  });
  const running = await instance(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('slider', { name: 'Damage' }).fill('1.5');
  await page.getByRole('slider', { name: 'Hit-stop' }).fill('100');
  const field = page.locator('#edit-chat aiur-composer textarea');
  await field.fill('Make the goblins faster');

  let unanswered = 0;
  await page.route('**/api/v1/me', (route) => {
    unanswered += 1;
    return route.abort('connectionfailed');
  });
  /* A check, its second try, and the check after them: by then the app has given up on the first. */
  for (const request of [1, 2, 3]) {
    await page.clock.fastForward(30_000);
    await expect.poll(() => unanswered).toBeGreaterThanOrEqual(request);
  }
  answerSaves();
  await expect
    .poll(() => api.transactions.flatMap(({ commands }) => commands))
    .toMatchObject([
      { op: 'set', control: 'combat.damage', value: 1.5 },
      { op: 'set', control: 'combat.hitstop', value: 100 },
    ]);
  await expect(page.getByText('Not saved')).toHaveCount(0);
  await expect(field).toHaveValue('Make the goblins faster');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(await instance(page), 'the same game kept running').toBe(running);
});

test('Resources opens for the edited game and goes back to the same running editor', async ({ page }) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar');
  const other = gamesResources.games[0]!;
  await page.route('**/api/v1/energy/resources', (route) =>
    route.fulfill({ json: { ...gamesResources, games: [other, { ...other, id: 'game', title: 'Goblin Cellar' }] } }),
  );
  const running = await instance(page);
  await page.getByRole('navigation', { name: 'Categories' }).getByRole('button', { name: 'Map' }).click();
  await page.locator('.ev').getByRole('link', { name: 'Minerals 62 percent, Gas 40 percent' }).click();
  await expect(page).toHaveURL(/\/g\/game\/resources\?mode=edit/);
  await expect(page.getByText('This game, this period')).toBeVisible();
  await expect(page.getByText(other.title)).toHaveCount(0);
  await expect(page.locator('.ogm-board.ev')).toBeHidden();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Map', exact: true, pressed: true })).toBeVisible();
  expect(await instance(page), 'the same game kept running').toBe(running);
});

test('a controller’s shoulder buttons step through the navs', async ({ page }) => {
  await page.setViewportSize(desktop);
  await openShell(page, 'Goblin Cellar');
  const zone = () =>
    page.evaluate(() => document.activeElement?.closest('[data-focus-zone]')?.getAttribute('data-focus-zone'));
  const seen = new Set<string>();
  for (let press = 0; press < 6; press++) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('ogm:zone', { detail: 'next' })));
    seen.add((await zone()) ?? 'none');
  }
  expect([...seen]).toEqual(expect.arrayContaining(['editor-bar', 'editor-rail', 'editor-palette']));
});

test('a game whose places are all filled has this editor without the preview switch', async ({ page }) => {
  await page.setViewportSize(portrait);
  await openShell(page, 'Goblin Cellar');
  /* A player's browser has no preview switch. */
  await page.addInitScript(() => localStorage.removeItem('ogm.editor.shell'));
  await page.reload();
  await expect(page.locator('.ogm-board.ev')).toBeVisible();
  await expect(page.locator('summary[aria-label="Game editor"]')).toHaveCount(0);
});

const folds = ['Collapse the categories', 'Collapse the tools', 'Collapse the panel'];

async function fold(page: Page) {
  for (const name of folds) await page.getByRole('button', { name }).click();
}

const navs = (page: Page) => page.locator('[data-editor-nav]').filter({ visible: true });
const instance = (page: Page) =>
  gameFrame(page)!.evaluate(() => (window as unknown as { __fixture: { instance: string } }).__fixture.instance);

/** The game's own Back button is on screen too. */
async function showGameBack(page: Page) {
  await gameFrame(page)!.evaluate(() => {
    const { __fixture: fixture } = window as unknown as { __fixture: { send(type: string, payload: unknown): void } };
    fixture.send('host.back', { enabled: true });
  });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await expect(back).toBeVisible();
  return back;
}

const task = 'Restyle the goblin review title so it reads well on a small phone';

/** A job whose conversation is longer than the chat, with a file in the creator's first message. */
async function converse(page: Page, job: { aiurIssueNumber: number | null }) {
  const plan = { title: task, summary: '', scope: { included: [], excluded: [] }, tickets: [] };
  const running = { id: 'j_1', gameId: 'game', branchId: 'main', creatorId: 'u1', state: 'running', plan };
  const messages = Array.from({ length: 24 }, (_, index) => ({
    ...{ id: `m_${index}`, job_id: 'j_1', at: '2026-11-01T09:12:30Z', kind: 'text' },
    actor: index % 3 ? 'agent' : 'creator',
    text: `Message ${index}, with enough words to fill the width of the conversation on a phone and on a desk`,
    ...(index === 0 && { attachments: [{ id: 'a_1', name: '4-games.png' }] }),
  }));
  const body = messages.map((message, id) => `id: ${id + 1}\nevent: message\ndata: ${JSON.stringify(message)}\n\n`);
  await page.route('**/api/v1/jobs?gameId=*', (route) =>
    route.fulfill({ json: { jobs: [{ ...running, ...job, updatedAt: '2026-11-01T09:01:00Z' }] } }),
  );
  await page.route('**/api/v1/games/game/tickets/57/workflow*', (route) => route.fulfill({ json: { workflow: null } }));
  await page.route('**/api/v1/games/game/tickets/57/detail*', (route) =>
    route.fulfill({ json: { title: task, status: 'working', media: [], timeline: [] } }),
  );
  await page.route('**/api/v1/games/game/tickets/57/conversation*', (route) =>
    route.fulfill({ json: { messages: [] } }),
  );
  await page.route('**/api/v1/jobs/j_1/chat*', (route) =>
    route.fulfill({ contentType: 'text/event-stream', body: body.join('') }),
  );
}

/** WCAG contrast of a text with the nearest fill behind it. */
const contrast = (text: Locator) =>
  text.evaluate((node) => {
    const light = (color: string) => {
      const [red, green, blue] = color
        .match(/[\d.]+/g)!
        .map((part) => Number(part) / 255)
        .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue! + 0.05;
    };
    let behind: Element = node;
    while (getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)') behind = behind.parentElement!;
    const [ink, fill] = [light(getComputedStyle(node).color), light(getComputedStyle(behind).backgroundColor)];
    return Math.max(ink, fill) / Math.min(ink, fill);
  });

/** At most three navs, and everything that can be pressed outside the game in full on the page, none of it over another. */
async function expectClear(page: Page, size: { width: number; height: number }) {
  expect(await navs(page).count()).toBeLessThanOrEqual(3);
  const faults = () =>
    page.evaluate(({ width, height }) => {
      const parts = [
        ...document.querySelectorAll(
          '[data-editor-nav], #edit-chat, .scene-strip, .ctop .mode, button, a[href], input',
        ),
      ]
        .filter((node) => !node.closest('[inert]'))
        .filter((node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        .map((node) => {
          let { left, top, right, bottom } = node.getBoundingClientRect();
          /* In a list that scrolls, the part in view. */
          for (let list = node.parentElement; list; list = list.parentElement) {
            if (getComputedStyle(list).overflow === 'visible') continue;
            const view = list.getBoundingClientRect();
            [left, top] = [Math.max(left, view.left), Math.max(top, view.top)];
            [right, bottom] = [Math.min(right, view.right), Math.min(bottom, view.bottom)];
          }
          const name = node.getAttribute('aria-label') ?? (node.textContent || node.className);
          return { node, name, left, top, right, bottom };
        })
        .filter(({ left, top, right, bottom }) => right - left > 1 && bottom - top > 1);
      return parts.flatMap((a, index) => [
        ...(a.left < 0 || a.top < 0 || a.right > width || a.bottom > height ? [`${a.name} leaves the page`] : []),
        ...parts
          .slice(index + 1)
          .filter((b) => !a.node.contains(b.node) && !b.node.contains(a.node))
          .filter((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1)
          .filter((b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)
          .map((b) => `${a.name} and ${b.name} overlap`),
      ]);
    }, size);
  await expect.poll(faults).toEqual([]);
}
