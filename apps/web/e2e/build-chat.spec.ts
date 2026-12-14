import { expect, test, type Page, type Route } from '@playwright/test';

import { installAuthRoutes } from './fixtures/auth-routes';
import { installGameApi } from './support/mock-game-api';

const jobId = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
const imageId = `sha256:${'a'.repeat(64)}`;
const secondId = `sha256:${'b'.repeat(64)}`;
const clipId = `sha256:${'c'.repeat(64)}`;
const imageUrl = `/blobs/sha256/${imageId.slice(7)}`;

const job = {
  id: jobId,
  gameId: 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
  branchId: 'main',
  creatorId: 'u1',
  kind: 'feature',
  complexity: 3,
  state: 'running',
  pausedReason: null,
  start: 'now',
  startAt: null,
  slot: 'edit',
  plan: {
    title: 'Add the moonlit door',
    summary: 'Add a door to the forest room.',
    scope: { included: ['door'], excluded: [] },
    tickets: [{ key: 'OGM-TEST', skills: [], dependsOn: [], acceptanceCriteria: ['The door opens.'] }],
  },
  reservation: { sizeClass: 'medium', confidence: 'low' },
  reservationUnits: 4,
  usageUnits: 1.5,
  reservationUsedPercent: 38,
  aiurRepo: null,
  aiurIssueNumber: 57,
  idempotencyKey: null,
  createdAt: '2026-11-01T09:00:00Z',
  updatedAt: '2026-11-01T09:01:00Z',
  terminalAt: null,
  stage: 'building',
  stageText: 'Building the door',
  progressPercent: 50,
};

const messages = [
  message('m_1', 'image', { text: 'First door sketch', media: media(imageId) }),
  message('m_2', 'image', { text: 'Moonlit door sketch', media: media(secondId) }),
  message('m_3', 'clip', {
    text: 'The door swings open',
    media: { ...media(clipId), poster_id: imageId, duration_ms: 4_000 },
  }),
  message('m_4', 'text', { text: 'I added the moonlight.' }),
  message('m_5', 'progress', { actor: 'system', text: 'Door animation wired up' }),
  message('m_6', 'command', {
    text: 'Which door looks right?',
    command: {
      decision_id: '',
      question: 'Which door looks right?',
      options: [
        { id: 'a', label: 'Wooden', media_id: 'm_1' },
        { id: 'b', label: 'Iron', media_id: 'm_2' },
      ],
      recommend: 'a',
      status: 'open',
    },
  }),
];

test.use({ serviceWorkers: 'block' });

test('phone build dock opens the streamed chat and posts text once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.goto('/all?test');

  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveAttribute('data-building', 'true');
  await openBuildChat(page);

  const title = page.locator('.build-chat-chat-head h3');
  await expect(title).toHaveText('Main version · Add the moonlit door');
  await expect(title).toHaveCSS('text-overflow', 'ellipsis');
  const titleBox = await title.boundingBox();
  const studioControls = await page.locator('.studio-menu-control').boundingBox();
  expect(titleBox).not.toBeNull();
  expect(studioControls).not.toBeNull();
  expect(titleBox!.x + titleBox!.width).toBeLessThan(studioControls!.x);
  await expect(page.locator('.studio-logo')).toBeHidden();
  const tabs = page.getByRole('group', { name: 'Conversation' });
  await expect(tabs).toHaveClass(/ogm-glass-segmented/);
  const selectedTab = tabs.getByRole('button', { name: 'Chat' });
  await expect(selectedTab).toHaveAttribute('aria-pressed', 'true');
  await expect(selectedTab).toHaveCSS('background-color', 'rgb(242, 234, 214)');
  await expect(selectedTab).toHaveCSS('border-width', '0px');
  await expect(tabs).toHaveCSS('border-radius', '999px');

  const panel = page.locator('.build-chat-panel');
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox())!.height).toBeCloseTo(page.viewportSize()!.height, 4);
  expect(
    Number.parseFloat(await panel.evaluate((element) => getComputedStyle(element).paddingBottom)),
  ).toBeGreaterThanOrEqual(12);

  await expect(page.locator('.build-chat-row.media img')).toHaveCount(2);
  const clip = page.locator('.build-chat-row.media video');
  await expect(clip).toHaveCount(1);
  await expect(clip).toHaveAttribute('poster', imageUrl);
  expect(await clip.evaluate((element) => (element as HTMLVideoElement).muted)).toBe(true);
  await expect(page.getByText('Door animation wired up')).toBeVisible();
  await expect(page.getByText('Which door looks right?', { exact: true })).toBeVisible();
  await expect(page.getByText('Question 1 of 3')).toBeVisible();

  const postedText = 'Make the moonlight warmer';
  const composer = page.locator('aiur-composer');
  await composer.locator('textarea').fill(postedText);
  await composer.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(postedText, { exact: true })).toHaveCount(1);

  await expect
    .poll(() =>
      page.evaluate(
        ({ id }) => {
          type JobsApi = { dockState: string; jobs: unknown[]; messagesByJob: Record<string, unknown[]> };
          type TestWindow = Window & { __ogmHost?: { get(name: string): unknown } };
          const api = (window as TestWindow).__ogmHost?.get('jobs') as JobsApi | undefined;
          return api
            ? { dockState: api.dockState, jobs: api.jobs.length, messages: api.messagesByJob[id]?.length }
            : null;
        },
        { id: jobId },
      ),
    )
    .toEqual({ dockState: 'chat', jobs: 1, messages: 7 });

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.build-chat-landscape-list')).toBeVisible();
  await expect(page.locator('.build-chat-chat-layout')).toHaveCSS('display', 'grid');
  await expect(page.locator('.build-chat-panel')).toHaveCSS('height', '390px');
});

test('model settings reads daemon routes without losing the phone chat', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const requests: string[] = [];
  await page.route(`**/api/v1/jobs/${jobId}/model-settings`, async (route) => {
    requests.push(route.request().method());
    await json(route, {
      configuredRoutes: [
        { position: 1, backend: 'codex', model: 'gpt-5.4', effort: 'medium' },
        { position: 2, backend: 'claude', model: 'sonnet', effort: null },
      ],
    });
  });
  await page.goto('/all?test');
  await openBuildChat(page);

  const draft = page.locator('aiur-composer textarea');
  await draft.fill('Keep my draft.');
  expect(requests).toEqual([]);
  const trigger = page.getByRole('button', { name: 'Model and effort settings' });
  await trigger.click();
  const settings = page.getByRole('dialog', { name: 'Add the moonlit door model and effort' });
  await expect(settings.getByText('gpt-5.4', { exact: true })).toBeVisible();
  await expect(settings.getByText('Unavailable', { exact: true })).toHaveCount(2);
  await expect(settings.getByRole('progressbar', { name: 'Job reservation used' })).toHaveAttribute(
    'aria-valuenow',
    '38',
  );
  expect(requests).toEqual(['GET']);
  await page.screenshot({ path: testInfo.outputPath('model-settings-phone.png') });

  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(draft).toHaveValue('Keep my draft.');
});

test('model settings remains available beside the native conversation with a legacy daemon', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => {
    customElements.define('aiur-conversation', class extends HTMLElement {});
  });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.route(`**/api/v1/jobs/${jobId}/model-settings`, (route) => json(route, { configuredRoutes: null }));
  await page.goto('/all?test');
  await openBuildChat(page);

  const native = page.locator('aiur-conversation');
  await expect(native).toHaveAttribute('data-tickets', '57');
  const original = await native.elementHandle();
  const trigger = page.getByRole('button', { name: 'Model and effort settings' });
  await trigger.click();
  const settings = page.getByRole('dialog', { name: 'Add the moonlit door model and effort' });
  await expect(settings.getByText('Configured routes unavailable.')).toBeVisible();
  await expect(settings.getByText('Unavailable', { exact: true })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('model-settings-native-landscape.png') });

  await settings.getByRole('button', { name: 'Close model settings' }).click();
  await expect(settings).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(await original?.evaluate((node) => node.isConnected)).toBe(true);
});

test('model settings follows the editor conversation and keeps its draft', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  await page.route('**/api/v1/jobs?gameId=game', (route) => json(route, { jobs: [{ ...job, gameId: 'game' }] }));
  await page.route(`**/api/v1/jobs/${jobId}/model-settings`, (route) => json(route, { configuredRoutes: null }));
  await page.goto('/g/game?mode=edit&test');

  const chatToggle = page.getByRole('button', { name: 'Chat', exact: true });
  await expect(chatToggle).toHaveAttribute('aria-controls', 'edit-chat');
  await chatToggle.click();
  const chat = page.locator('#edit-chat');
  const draft = chat.locator('aiur-composer textarea');
  await draft.fill('Keep this editor draft.');
  const trigger = chat.getByRole('button', { name: 'Model and effort settings' });
  await trigger.click();
  const settings = page.getByRole('dialog', { name: 'Add the moonlit door model and effort' });
  await expect(settings.getByText('Configured routes unavailable.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(draft).toHaveValue('Keep this editor draft.');
});

test('large pasted text becomes a compact attachment on phone and desktop', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize(
    testInfo.project.name === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.route('**/api/v1/jobs/*/chat/attachments', async (route) =>
    json(route, { id: 'a_pasted_text', kind: 'text', name: 'pasted-text.txt', mime: 'text/plain', bytes: 1_501 }, 201),
  );
  await page.goto('/all?test', { waitUntil: 'domcontentloaded' });
  await openBuildChat(page);

  const composer = page.locator('#chat-dock-slot aiur-composer');
  const textbox = composer.locator('textarea');
  const smallPasteAccepted = await textbox.evaluate((element) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'a'.repeat(1_500));
    return element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  expect(smallPasteAccepted).toBe(true);
  const largePaste = 'a'.repeat(1_501);
  const largePasteAccepted = await textbox.evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    return element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, largePaste);
  expect(largePasteAccepted).toBe(false);
  const chip = composer.locator('.chip');
  await expect(chip.locator('span')).toHaveText('pasted-text.txt');
});

// #222: files reach the builder as attachment ids on the message; the composer only shows their names.
test('attaches files with the button and by pasting an image, then sends them with the message', async ({ page }) => {
  // Two uploads and a post on top of the dock flow, which alone takes most of the default budget on software GL.
  test.setTimeout(60_000);
  await installAuthRoutes(page, { signedIn: true });
  const uploads: { type: string; name: string }[] = [];
  const posts: unknown[] = [];
  await installBuildRoutes(page, { posts });
  await page.route('**/api/v1/jobs/*/chat/attachments', async (route) => {
    const headers = route.request().headers();
    const name = decodeURIComponent(headers['x-file-name'] ?? '');
    uploads.push({ type: headers['content-type'] ?? '', name });
    const image = (headers['content-type'] ?? '').startsWith('image/');
    await json(
      route,
      {
        // Keyed by file, not arrival: the composer uploads all attachments at once, so they can land in any order.
        id: `a_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e${name === 'pasted-door.png' ? '02' : '01'}`,
        kind: image ? 'image' : 'text',
        name,
        mime: image ? 'image/webp' : 'text/markdown',
        bytes: 9,
      },
      201,
    );
  });
  await page.goto('/all?test');
  await openBuildChat(page);

  const chooser = page.waitForEvent('filechooser');
  const aiurComposer = page.locator('#chat-dock-slot aiur-composer');
  await aiurComposer.getByRole('button', { name: 'Add assets' }).click();
  await page.getByRole('dialog', { name: 'Add assets' }).getByRole('button', { name: 'Attach files' }).click();
  await (
    await chooser
  ).setFiles([
    { name: 'door-notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Door\nMake it creak.\n') },
    { name: 'blocked.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') },
  ]);
  const chips = aiurComposer.locator('.chip');
  await expect(chips).toHaveCount(1);
  await expect(chips.locator('span')).toHaveText(['door-notes.md']);

  const textbox = aiurComposer.locator('textarea');
  await textbox.evaluate((element) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'pasted-door.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(chips.locator('span')).toHaveText(['door-notes.md', 'pasted-door.png']);

  await textbox.fill('Use these for the door');
  await aiurComposer.getByRole('button', { name: 'Send' }).click();
  await expect(chips).toHaveCount(0);
  await expect
    .poll(() => posts)
    .toEqual([
      {
        text: 'Use these for the door',
        attachments: ['a_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01', 'a_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e02'],
      },
    ]);
  expect(uploads).toHaveLength(2);
  expect(uploads).toEqual(
    expect.arrayContaining([
      { type: 'text/markdown', name: 'door-notes.md' },
      { type: 'image/png', name: 'pasted-door.png' },
    ]),
  );
});

test('a broken picker leaves the chat dock mounted', async ({ page }) => {
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page, { brokenPicker: true });
  await page.goto('/all?test');

  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
});

test('asking for a change with no build running starts an edit job and streams it', async ({ page }) => {
  // The game frame and its host menu can start slowly on a busy CI runner.
  test.setTimeout(120_000);
  await installAuthRoutes(page, { signedIn: true });
  await installGameApi(page);
  const created: Array<Record<string, unknown>> = [];
  const editJob = {
    ...job,
    id: 'j_0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
    gameId: 'game',
    creatorId: 'u1',
    state: 'admitted',
    stage: 'queued_ogm',
    stageText: undefined,
    progressPercent: 0,
    plan: { ...job.plan, title: 'Make the door glow' },
  };
  const streamed: string[] = [];
  let jobResponses = 0;
  let admissionStarted = false;
  let postAdmissionJobRequests = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/jobs' && request.method() === 'POST') admissionStarted = true;
    if (admissionStarted && url.pathname === '/api/v1/jobs' && url.searchParams.has('gameId')) {
      postAdmissionJobRequests += 1;
    }
  });
  // Registered after installGameApi, so these win over its catch-all.
  await page.route('**/api/v1/games', (route) => json(route, { games: [{ id: 'game', ownerId: 'u1' }] }));
  await page.route('**/api/v1/jobs?gameId=*', async (route) => {
    await json(route, { jobs: created.length > 0 ? [editJob] : [] });
    jobResponses += 1;
  });
  await page.route('**/api/v1/jobs', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    created.push(route.request().postDataJSON() as Record<string, unknown>);
    return json(
      route,
      {
        jobId: editJob.id,
        state: 'admitted',
        reservation: editJob.reservation,
        slot: 'edit',
      },
      201,
    );
  });
  await page.route('**/api/v1/jobs/*/chat*', async (route) => {
    streamed.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
  });
  await page.route(`**/api/v1/jobs/${editJob.id}/model-settings`, (route) => json(route, { configuredRoutes: null }));
  await page.route('**/api/v1/budget/status', (route) => json(route, { unitLabel: 'coins' }));
  await page.route('**/api/v1/voice/token', (route) => json(route, { error: 'unavailable' }, 503));

  await page.clock.install();
  await page.goto('/g/game?test');
  await expect.poll(() => jobResponses).toBeGreaterThan(0);
  // Jobs can load before the game frame. Wait for the host pause menu to register before opening it.
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window as Window & { __ogmHost?: { game?: { bridgeState: string } } }).__ogmHost?.game?.bridgeState,
        ),
      { timeout: 60_000 },
    )
    .toBe('ready');
  await expect(page.locator('.platform-hud')).toHaveCount(1, { timeout: 60_000 });
  // Open the editor from the play menu before asking for a change.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Ask for a change' }).first().click();
  await expect(page.getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();

  // The clock jump triggers a poll; finish it before admission, then keep polling frozen.
  const pendingPoll = page.waitForResponse((response) => response.url().includes('/api/v1/jobs?gameId='));
  await page.clock.pauseAt(Date.now() + 60_000);
  await pendingPoll;
  const composer = page.locator('#chat-dock-slot aiur-composer');
  const settingsTrigger = page.locator('#chat-dock-slot').getByRole('button', { name: 'Model and effort settings' });
  await expect(settingsTrigger).toHaveCount(0);
  await composer.locator('textarea').fill('Make the door glow');
  await composer.getByRole('button', { name: 'Send' }).click({ force: true });

  await expect.poll(() => created.length).toBe(1);
  expect(created[0]).toMatchObject({ gameId: 'game', branchId: 'main', kind: 'feature', start: 'now' });
  await expect.poll(() => streamed).toContain(`/api/v1/jobs/${editJob.id}/chat`);
  await expect.poll(() => postAdmissionJobRequests).toBeGreaterThan(0);
  await page.clock.resume();
  await expect(page.getByRole('heading', { name: 'Make the door glow' })).toBeVisible();
  await settingsTrigger.click();
  const settings = page.getByRole('dialog', { name: 'Make the door glow model and effort' });
  await expect(settings.getByText('Configured routes unavailable.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(settingsTrigger).toBeFocused();
  await page.getByRole('button', { name: 'Menu' }).click();
  // The editor's Activity tool lists the job (#1326).
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: /^Activity/ })
    .click();
  // An admitted job waits in Build order until it starts (ticket 2041).
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: /^Build order/ })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: /Make the door glow/ }),
  ).toBeVisible({ timeout: 2_000 });
});

// #1223: each composer failure names its cause on the phone and reaches the API log.
test('names a blocked microphone and a refused voice token at 390x844', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  let dictationConnected = false;
  await page.routeWebSocket('wss://dictation.example.test/**', (socket) => {
    dictationConnected = true;
    socket.onMessage((message) => {
      if ((JSON.parse(String(message)) as { type: string }).type === 'commit') {
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: '' }));
        socket.send(JSON.stringify({ v: 1, type: 'ended' }));
      }
    });
  });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const reports: unknown[] = [];
  await page.route('**/api/v1/voice/token', (route) => json(route, { error: 'forbidden' }, 403));
  await page.route('**/api/v1/voice/dictation-token', (route) => json(route, { error: 'forbidden' }, 403));
  await page.route('**/api/v1/voice/client-error', async (route) => {
    reports.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.goto('/all?test');
  await openBuildChat(page);

  const composer = page.locator('#chat-dock-slot aiur-composer');
  const alert = page.locator('.build-chat-panel [role="alert"]');
  await composer.getByRole('button', { name: 'Dictate' }).click();
  await composer.getByRole('button', { name: 'Stop and send' }).click();
  await expect(alert).toHaveText(/^Microphone blocked\..*Safari.*\(dictation: mic_denied\)$/);
  await page.screenshot({ path: testInfo.outputPath('mic-denied.png') });
  await expect.poll(() => reports).toContainEqual(expect.objectContaining({ action: 'dictation', code: 'mic_denied' }));

  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const destination = audio.createMediaStreamDestination();
      const oscillator = audio.createOscillator();
      oscillator.connect(destination);
      oscillator.start();
      await audio.resume();
      return destination.stream;
    };
  });
  await page.route('**/api/v1/voice/dictation-token', (route) =>
    json(route, { token: 'dictation-token', url: 'wss://dictation.example.test/session' }),
  );
  await composer.getByRole('button', { name: 'Dictate' }).click();
  await expect.poll(() => dictationConnected).toBe(true);
  await composer.getByRole('button', { name: 'Switch to voice conversation' }).click();
  await expect(alert).toHaveText('Voice unavailable. (voice: api_403)');
  await page.screenshot({ path: testInfo.outputPath('token-403.png') });
  await expect.poll(() => reports).toContainEqual(expect.objectContaining({ action: 'voice', code: 'api_403' }));
});

test('names a message the build chat could not send at 390x844', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  const reports: unknown[] = [];
  await page.route('**/api/v1/jobs/*/chat*', (route) =>
    route.request().method() === 'POST' ? json(route, { error: 'internal' }, 500) : route.fallback(),
  );
  await page.route('**/api/v1/voice/client-error', async (route) => {
    reports.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.goto('/all?test');
  await openBuildChat(page);

  const textarea = page.locator('#chat-dock-slot aiur-composer textarea');
  await textarea.fill('Make the door glow');
  await textarea.press('Enter');
  await expect(page.locator('.build-chat-panel [role="alert"]')).toHaveText('Message not sent. (send: api_500)');
  await page.screenshot({ path: testInfo.outputPath('send-500.png') });
  await expect.poll(() => reports).toContainEqual(expect.objectContaining({ action: 'send', code: 'api_500' }));
});

async function installBuildRoutes(page: Page, options: { brokenPicker?: boolean; posts?: unknown[] } = {}) {
  await page.route('**/blobs/sha256/*', (route) =>
    route.fulfill({
      path: route.request().url().endsWith(clipId.slice(7))
        ? 'e2e/fixtures/tiny.mp4'
        : 'public/proto/art/goblin-play.webp',
    }),
  );
  await page.route('**/api/v1/games', (route) =>
    json(route, {
      games: options.brokenPicker
        ? [
            {
              id: job.gameId,
              title: { broken: true },
              ownerId: job.creatorId,
              repo: null,
              createdAt: job.createdAt,
            },
          ]
        : [{ id: job.gameId, title: 'Moonlit Door', ownerId: job.creatorId }],
    }),
  );
  await page.route('**/api/v1/jobs?gameId=*', (route) => json(route, { jobs: [job] }));
  await page.route('**/api/v1/jobs?state=active', (route) => json(route, { jobs: [] }));
  await page.route('**/api/v1/budget/status', (route) => json(route, { unitLabel: 'coins' }));
  await page.route('**/api/v1/voice/token', (route) => json(route, { error: 'unavailable' }, 503));
  await page.route('**/api/v1/notifications/stream', (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' }),
  );
  await page.route('**/api/v1/jobs/*/commands/budget', (route) => json(route, { used: 1, max: 3 }));
  await page.route('**/api/v1/jobs/*/chat*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { text: string };
      options.posts?.push(body);
      return json(route, message('m_7', 'text', { actor: 'creator', text: body.text, at: new Date().toISOString() }));
    }
    const body = messages
      .map((value, index) => `id: ${index + 1}\nevent: message\ndata: ${JSON.stringify(value)}\n`)
      .join('\n');
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: `${body}\n` });
  });
  await page.route('**/media.example.test/**', async (route) =>
    route.fulfill({ status: 200, contentType: 'video/mp4', body: '' }),
  );
}

async function openBuildChat(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          type TestWindow = Window & { __ogmHost?: { get(name: string): unknown } };
          return Boolean((window as TestWindow).__ogmHost?.get('jobs'));
        }),
      { timeout: 30_000 },
    )
    .toBe(true);
  await page.evaluate((id) => {
    type JobsApi = { open(jobId: string): void };
    type TestWindow = Window & { __ogmHost?: { get(name: string): unknown } };
    ((window as TestWindow).__ogmHost?.get('jobs') as JobsApi).open(id);
  }, jobId);
}

function message(id: string, kind: string, overrides: Record<string, unknown>) {
  return {
    id,
    job_id: jobId,
    at: '2026-11-01T09:12:30Z',
    actor: 'agent',
    kind,
    ...overrides,
  };
}

function media(id: string) {
  return { id, width: 640, height: 360 };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test('build composer keeps voice controls at the right through dictation and live voice', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  test.skip(testInfo.project.name !== 'phone', 'Phone portrait layout assertion.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/**', (route) => json(route, { error: 'not_found' }, 404));
  await installAuthRoutes(page, { signedIn: true });
  await installBuildRoutes(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const audio = new AudioContext();
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const destination = audio.createMediaStreamDestination();
        gain.gain.value = 0.15;
        const modulation = audio.createOscillator();
        const modulationDepth = audio.createGain();
        modulation.frequency.value = 0.8;
        modulationDepth.gain.value = 0.08;
        modulation.connect(modulationDepth).connect(gain.gain);
        modulation.start();
        oscillator.connect(gain).connect(destination);
        oscillator.start();
        await audio.resume();
        return destination.stream;
      },
    });
  });
  await page.route('**/api/v1/voice/dictation-token', (route) =>
    json(route, { token: 'dictation-token', url: 'wss://dictation.example.test/session' }),
  );
  await page.route('**/api/v1/voice/token', (route) =>
    json(route, { token: 'voice-token', url: 'wss://voice.example.test/session' }),
  );
  await page.routeWebSocket('wss://dictation.example.test/**', (socket) => {
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message)) as { type: string };
      if (frame.type === 'audio')
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'partial', text: 'Make the moonlight warmer' }));
      if (frame.type === 'commit') {
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: 'Make the moonlight warmer' }));
        socket.send(JSON.stringify({ v: 1, type: 'ended' }));
      }
    });
  });
  let receivedVoiceText = '';
  await page.routeWebSocket('wss://voice.example.test/**', (socket) => {
    socket.onMessage((message) => {
      const frame = JSON.parse(String(message)) as { type: string; text?: string };
      if (frame.type === 'start')
        socket.send(JSON.stringify({ v: 1, type: 'state', state: 'ready', capabilities: { text: true } }));
      if (frame.type === 'text') {
        receivedVoiceText = frame.text ?? '';
        socket.send(JSON.stringify({ v: 1, type: 'transcript', kind: 'final', text: receivedVoiceText }));
        socket.send(
          JSON.stringify({ v: 1, type: 'agent_text', turn_id: 'turn-1', text: 'I started the run.', final: true }),
        );
      }
    });
  });
  await page.context().grantPermissions(['microphone']);
  await page.goto('/all?test');
  await openBuildChat(page);
  const composer = page.locator('aiur-composer');
  const card = composer.locator('[part="card"]');
  const attach = composer.locator('[part="attach"]');
  const mic = composer.locator('[part="mic"]');
  const voice = composer.locator('[part="voice"]');
  const send = composer.locator('[part="send"]');
  const input = composer.locator('[part="input"]');
  const composerStack = page.locator('.build-chat-composer-stack');

  const idleMic = await mic.boundingBox();
  const idleSend = await send.boundingBox();
  expect(idleMic).not.toBeNull();
  expect(idleSend).not.toBeNull();
  expect(idleMic!.x).toBeLessThan(idleSend!.x);
  expect(idleMic!.width).toBe(40);
  expect(idleSend!.width).toBe(40);
  expect(await card.evaluate((node) => getComputedStyle(node).borderRadius)).toBe('28px');
  await expect(card).toHaveCSS('border-top-width', '1px');
  await expect(card).toHaveCSS('border-right-width', '1px');
  await expect(card).toHaveCSS('border-top-color', 'rgba(242, 234, 214, 0.32)');
  await expect(card).toHaveCSS('border-right-color', 'rgba(0, 0, 0, 0.6)');
  expect(await card.evaluate((node) => getComputedStyle(node).boxShadow)).toContain('0px 12px 32px');
  await expect(attach).toHaveCSS('border-width', '0px');
  await expect(attach).toHaveCSS('box-shadow', 'none');
  await expect(mic).toHaveCSS('border-width', '0px');
  await expect(mic).toHaveCSS('box-shadow', 'none');
  await expect(mic).toHaveCSS('border-radius', '999px');
  await expect(send).toHaveCSS('border-radius', '999px');
  await expect(send).toHaveCSS('background-color', 'rgb(116, 200, 237)');
  await expect(send).toHaveCSS('opacity', '1');

  await mic.click();
  await expect(composer).toHaveAttribute('data-recording', '');
  await expect(mic).toBeVisible();
  await expect(mic).toHaveAttribute('aria-label', 'Mute microphone');
  await expect(mic).toHaveCSS('background-color', 'rgb(116, 200, 237)');
  await expect(input).toHaveValue('Make the moonlight warmer');
  await expect(input).toHaveCSS('overflow-wrap', 'break-word');
  await expect(input).toHaveCSS('word-break', 'normal');
  await expect(composer.locator('[part="waveform"]')).toBeVisible();
  await expect(composer.locator('[part="voice"]')).toBeVisible();
  await expect
    .poll(() =>
      composer.evaluate((node) => {
        const heights = Array.from(node.shadowRoot!.querySelectorAll<HTMLElement>('[part="waveform"] i')).map(
          (bar) => bar.getBoundingClientRect().height,
        );
        return Math.max(...heights);
      }),
    )
    .toBeGreaterThan(2);
  await expect
    .poll(
      () =>
        composer.evaluate((node) => {
          const heights = Array.from(node.shadowRoot!.querySelectorAll<HTMLElement>('[part="waveform"] i')).map(
            (bar) => bar.getBoundingClientRect().height,
          );
          return Math.max(...heights) - Math.min(...heights);
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(1);
  expect(await input.inputValue()).toBe('Make the moonlight warmer');
  const recordingMic = await mic.boundingBox();
  const recordingSend = await send.boundingBox();
  const inputBox = await input.boundingBox();
  const composerBox = await composer.boundingBox();
  expect(Math.abs(recordingMic!.x - idleMic!.x)).toBeLessThan(1);
  expect(Math.abs(recordingSend!.x - idleSend!.x)).toBeLessThan(1);
  expect(inputBox!.width).toBeGreaterThan(composerBox!.width * 0.9);
  expect(inputBox!.y + inputBox!.height).toBeLessThan((await composer.locator('[part="voice"]').boundingBox())!.y);
  const dictationStackBox = await composerStack.boundingBox();
  expect(inputBox!.x).toBeGreaterThanOrEqual(dictationStackBox!.x);
  expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(dictationStackBox!.x + dictationStackBox!.width + 1);

  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', 'Unmute microphone');
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await expect(composer.locator('[part="waveform"] i').first()).toHaveCSS('transition-duration', '0s');
  await expect(mic).toHaveCSS('background-color', 'rgb(116, 200, 237)');
  await expect(mic).toHaveCSS('opacity', '0.58');
  await expect
    .poll(() =>
      composer.evaluate((node) =>
        Math.max(
          ...Array.from(node.shadowRoot!.querySelectorAll<HTMLElement>('[part="waveform"] i')).map(
            (bar) => bar.getBoundingClientRect().height,
          ),
        ),
      ),
    )
    .toBeLessThanOrEqual(3);
  await mic.click();
  await expect(mic).toHaveAttribute('aria-label', 'Mute microphone');
  await composer.locator('[part="voice"]').click();
  await page.getByRole('dialog', { name: 'Live voice' }).getByRole('button', { name: 'Back to chat' }).click();
  await expect(voice).toHaveAttribute('aria-pressed', 'true');
  await expect(composer.locator('[part="voice"] svg path').first()).toHaveAttribute('stroke-width', '1.5');
  await expect(composer.locator('[part="voice"] svg path').first()).toHaveAttribute('fill', 'var(--blue-b)');
  await expect(composer.locator('[part="waveform"]')).toBeVisible();
  await expect
    .poll(() =>
      composer.evaluate((node) =>
        Math.max(
          ...Array.from(node.shadowRoot!.querySelectorAll<HTMLElement>('[part="waveform"] i')).map(
            (bar) => bar.getBoundingClientRect().height,
          ),
        ),
      ),
    )
    .toBeGreaterThan(2);
  await expect
    .poll(
      () =>
        composer.evaluate((node) => {
          const heights = Array.from(node.shadowRoot!.querySelectorAll<HTMLElement>('[part="waveform"] i')).map(
            (bar) => bar.getBoundingClientRect().height,
          );
          return Math.max(...heights) - Math.min(...heights);
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(1);
  await expect(mic).toBeVisible();
  await expect(mic).toHaveAttribute('aria-label', 'Mute microphone');
  await expect.poll(() => receivedVoiceText).toBe('Make the moonlight warmer');
  const liveConversation = page.getByRole('log', { name: 'Live voice conversation' });
  await expect(liveConversation.getByText('Make the moonlight warmer')).toBeVisible();
  await expect(liveConversation.getByText('I started the run.')).toBeVisible();
  const userBubble = liveConversation.locator('[aria-label="you"]');
  const agentBubble = liveConversation.locator('[aria-label="agent"]');
  await expect(userBubble).toHaveClass(/creator/);
  await expect(agentBubble).toHaveClass(/agent/);
  await expect(userBubble).toHaveCSS('overflow-wrap', 'break-word');
  await expect(userBubble).toHaveCSS('word-break', 'normal');
  await expect(userBubble).toHaveCSS(
    'background-color',
    await agentBubble.evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  await expect(userBubble).toHaveCSS('max-width', '84%');
  await expect(userBubble).toHaveCSS('padding', '10px 14px');
  await expect(userBubble).toHaveCSS('font-size', '15px');
  await expect(agentBubble).toHaveCSS('align-self', 'flex-start');
  await expect(userBubble).toHaveCSS('align-self', 'flex-end');
  const userBubbleBox = await userBubble.boundingBox();
  const agentBubbleBox = await agentBubble.boundingBox();
  expect(userBubbleBox!.x).toBeGreaterThan(agentBubbleBox!.x);
  expect(userBubbleBox!.y).toBeLessThan(agentBubbleBox!.y);
  expect(userBubbleBox!.y + userBubbleBox!.height).toBeLessThan((await voice.boundingBox())!.y);
  await composer.locator('[part="voice"]').click({ timeout: 15_000 });
});
