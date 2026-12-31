import { existsSync } from 'node:fs';
import { expect, test, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';

import type { GameCommand } from '@ogm/contracts';

import { authenticatedJson, installAuthRoutes } from './fixtures/auth-routes';
import { artifactShot } from './support/artifact-shot';

// The review deck's first real decks (A3): the Blobs' six voice samples (Open-Games #53) and the 3x3 image-mock matrix
// (Open-Games games/blobs/review/mock-matrix). Each Command opens as one link on a phone and judges its cards one at a
// time; once every card has a vote the deck answers with the whole like/dislike map and the creator's reasons (#631).
const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';

const VOICE_DECK = 'cp_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e72';
const IMAGE_DECK = 'cp_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e75';

const answerBodies: Array<Record<string, unknown>> = [];
// Every vote is saved on the server as it is cast (#631): the draft bodies in the order they were sent.
const draftBodies: Array<{ cards: unknown[] }> = [];

// A 16-bit PCM WAV of the given length, so the audio card has something real to play.
function silentWav(seconds: number): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(Math.floor(rate * seconds) * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

// Two seconds: long enough to verify playback advances while keeping the sample short.
const WAV = silentWav(2);

// A still per card, drawn as an SVG so the image deck needs no binary fixtures.
function cardSvg(index: number): string {
  const hue = (index * 40) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <rect width="320" height="320" fill="hsl(${hue} 32% 28%)"/>
  <circle cx="160" cy="150" r="86" fill="hsl(${hue} 44% 52%)"/>
  <circle cx="126" cy="132" r="20" fill="#282828"/>
  <circle cx="194" cy="132" r="20" fill="#282828"/>
  <path d="M112 190 Q160 226 208 190" stroke="#282828" stroke-width="12" fill="none" stroke-linecap="round"/>
  <text x="160" y="288" font-family="sans-serif" font-size="40" fill="#ebdbb2" text-anchor="middle">${index + 1}</text>
</svg>`;
}

function voiceCommand(): GameCommand {
  return {
    job_id: 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f',
    ticket: '570',
    title: 'Pick the Blobs voices',
    command_id: VOICE_DECK,
    decision_id: 'd_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e73',
    version: 2,
    question: 'Which voice should the Blobs use?',
    options: Array.from({ length: 6 }, (_, index) => ({
      id: `v${index + 1}`,
      label: `Voice ${index + 1}`,
      media: {
        url: `https://media.example.test/voices/v${index + 1}.wav`,
        width: 320,
        height: 320,
        duration_ms: 2000,
      },
    })),
    recommend: 'v2',
    blocking: true,
    pick: 'one',
    opened_at: '2026-11-07T17:40:00.000Z',
    review_number: 1,
  };
}

function imageCommand(): GameCommand {
  return {
    job_id: 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e74',
    ticket: '570',
    title: 'Pick the Blobs look',
    command_id: IMAGE_DECK,
    decision_id: 'd_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e76',
    version: 3,
    question: 'Which Blobs look should the mock matrix keep?',
    options: Array.from({ length: 9 }, (_, index) => ({
      id: `m${index + 1}`,
      label: `Mock ${index + 1}`,
      media: {
        url: `https://media.example.test/matrix/m${index + 1}.svg`,
        width: 320,
        height: 320,
      },
    })),
    recommend: 'm5',
    blocking: true,
    pick: 'many',
    opened_at: '2026-11-07T17:41:00.000Z',
    review_number: 2,
  };
}

// A Command opened with no short summary (#594): aiur's own Decision API then hands the whole question over as the
// title, the way Kevin's phone showed it. The screen still heads it with a few words.
const LONG_QUESTION =
  'Which of these two voices should the Blobs use for their idle chatter, given that the narrator already sits ' +
  'in the low register and the hub music leaves little room in the mids? Pick the one that reads as small and warm ' +
  'on a phone speaker without getting lost under the music.';

function longCommand(): GameCommand {
  return {
    ...voiceCommand(),
    title: LONG_QUESTION,
    command_id: 'cp_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e77',
    decision_id: 'd_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e78',
    question: LONG_QUESTION,
    options: voiceCommand().options.slice(0, 2),
    review_number: 3,
  };
}

// Reduced motion holds the review's drifting glows still: under CI's software renderer, repainting them every frame
// starves screenshots and clicks past the test timeout.
test.use({ serviceWorkers: 'block', video: 'on', reducedMotion: 'reduce' });

test.beforeEach(() => {
  answerBodies.length = 0;
  draftBodies.length = 0;
});

test('judges six voice samples and sends the explicit answer', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  await openDeck(page, voiceCommand().review_number!, { dropAnswered: true });

  const deck = page.getByRole('article', { name: voiceCommand().question });
  await expect(deck).toBeVisible();
  await expect(deck.locator('audio')).toHaveCount(6);
  const audio = deck.getByLabel('Voice 1 audio');
  await expect(audio).toHaveAttribute('src', 'https://media.example.test/voices/v1.wav');
  await expect.poll(() => audio.evaluate((element) => (element as HTMLAudioElement).duration)).toBeGreaterThan(0.5);
  await expect(deck.getByRole('button', { name: 'Send review' })).toHaveCount(0);
  await capture(page, testInfo, 'voice-deck-card-1');

  await pick(deck, 'A');
  await dislike(page, deck, 'B', 'Voice 2', 'Too robotic; the sibilants hiss');
  await pick(deck, 'C');
  await dislike(page, deck, 'D', 'Voice 4');
  await pick(deck, 'E');
  await pick(deck, 'F');
  await expect.poll(() => draftBodies.at(-1)?.cards.length).toBe(6);
  expect(answerBodies).toEqual([]);
  await deck.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByRole('heading', { name: 'Saved' })).toBeVisible();
  expect(answerBodies).toEqual([
    {
      option_id: 'v1',
      expected_version: 2,
      review: {
        likes: ['v1', 'v3', 'v5', 'v6'],
        dislikes: [{ option_id: 'v2', reason: 'Too robotic; the sibilants hiss' }, { option_id: 'v4' }],
        reReview: false,
      },
    },
  ]);
  await capture(page, testInfo, 'voice-deck-sent');
  await page.getByRole('button', { name: 'Change' }).click();
  await expect(deck).toBeVisible();
  await expect(deck.getByRole('button', { name: 'Send review' })).toHaveCount(0);
});

// An agent's pushed scene opens from its review on a phone (#1212): the link lands in the map maker on that scene, at
// the revision this ticket wrote.
test('links the scene the ticket pushed to the map maker', async ({ page }, testInfo) => {
  await installAuthRoutes(page, { signedIn: true });
  await installReviewApi(page, { scenes: true });
  await page.goto(`/blobs/review/${imageCommand().review_number!}`);

  const scene = page.getByRole('link', { name: 'Edit Goblin cave' });
  await expect(scene).toBeVisible();
  await expect(scene).toHaveAttribute('href', `/g/${gameId}?mode=edit&scene=goblin-cave&rev=3`);
  await expect(page.getByRole('link', { name: 'Edit Graveyard' })).toHaveCount(0);
  await capture(page, testInfo, 'review-scene-link');
});

// Kevin (#597): an optional voice button inside the decision that never covers the media or the options.
test('offers voice about the decision without covering the cards or the options', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  await installAuthRoutes(page, { signedIn: true });
  await installReviewApi(page, { voice: true });
  await page.goto(`/blobs/review/${imageCommand().review_number!}`);

  const voice = page.getByRole('button', { name: 'Talk about this decision' });
  await expect(voice).toBeVisible({ timeout: 30_000 });
  const button = (await voice.boundingBox())!;
  const covered = [page.locator('.rv-ab'), page.locator('.rv-row')];
  for (const target of covered) {
    const box = (await target.boundingBox())!;
    const overlaps =
      button.x < box.x + box.width &&
      box.x < button.x + button.width &&
      button.y < box.y + box.height &&
      box.y < button.y + button.height;
    expect(overlaps).toBe(false);
  }
  // The token asked for names this decision, which is what the agent is briefed on first.
  expect(voiceTokenTargets.at(-1)).toMatchObject({ command_id: imageCommand().decision_id, ticket: '570' });
  await capture(page, testInfo, 'decision-voice-button');
});

test('judges nine image options with the keyboard and sends once', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  await openDeck(page, imageCommand().review_number!);
  const deck = page.getByRole('article', { name: imageCommand().question });
  await expect(deck.locator('.choice img')).toHaveCount(9);
  const first = deck.getByRole('button', { name: 'Open A: Mock 1' });
  await expect
    .poll(() => first.locator('img').evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await capture(page, testInfo, 'image-deck-card-1');
  await first.click();
  const viewer = page.getByRole('dialog', { name: 'Mock 1' });
  await expect(viewer.locator('img')).toHaveAttribute('src', 'https://media.example.test/matrix/m1.svg');
  await expect(viewer.locator('img')).toHaveCSS('object-fit', 'contain');
  await capture(page, testInfo, 'image-deck-fullscreen');
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer).toHaveCount(0);
  /* On a narrow phone the pictures are small, and a tap on the middle of one still opens it instead of voting. */
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 740 });
  await first.click();
  await viewer.getByRole('button', { name: 'Close' }).click();
  await page.setViewportSize(size);
  for (const letter of ['A', 'B', 'C', 'D']) {
    await deck.getByRole('button', { name: `${letter}, thumbs up` }).press('Enter');
  }
  await pick(deck, 'D');
  await expect(deck.getByRole('button', { name: 'D, thumbs up' })).toHaveAttribute('aria-pressed', 'false');
  await pick(deck, 'D');
  await dislike(page, deck, 'E', 'Mock 5', 'The ears read as horns');
  for (const letter of ['F', 'G', 'H']) await pick(deck, letter);
  await dislike(page, deck, 'I', 'Mock 9');
  expect(answerBodies).toEqual([]);
  await deck.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByRole('heading', { name: 'Saved' })).toBeVisible();
  expect(answerBodies).toEqual([
    {
      option_id: 'm1',
      expected_version: 3,
      review: {
        likes: ['m1', 'm2', 'm3', 'm4', 'm6', 'm7', 'm8'],
        dislikes: [{ option_id: 'm5', reason: 'The ears read as horns' }, { option_id: 'm9' }],
        reReview: false,
      },
    },
  ]);
  await capture(page, testInfo, 'image-deck-sent');
});

test('heads a long-question review with a short title, an X and nothing over the deck', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  await openDeck(page, longCommand().review_number!);
  await page.getByRole('article', { name: LONG_QUESTION }).waitFor();
  await capture(page, testInfo, 'long-question');

  // The title is a few words of the question, never the question itself.
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Which of these two voices…');
  await expect(page.getByRole('button', { name: 'Back to the game' })).toHaveCount(0);

  // The full question is the shared review card's heading.
  await expect(page.getByRole('article', { name: LONG_QUESTION })).toBeVisible();
  // The screen is the deck's alone: no app menu, logo or chat dock floats over it. Checked by style, not visibility, so
  // an empty dock cannot pass for a hidden one.
  for (const chrome of ['.studio-menu-control', '.studio-logo', '#chat-dock-slot']) {
    await expect(page.locator(chrome)).toHaveCSS('display', 'none');
  }
  // Nothing sits over the X: the point at its centre hits the button itself.
  const close = page.getByRole('button', { name: 'Close' });
  const box = (await close.boundingBox())!;
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest('button')?.getAttribute('aria-label'),
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit).toBe('Close');
  expect(box.x + box.width, 'the X before the title, as on its board').toBeLessThan((await heading.boundingBox())!.x);
  await expect(page.locator('.review-screen-deck'), 'the arrows stand clear of the card').toHaveCSS('row-gap', '12px');
  // The X closes the deck onto the game's rows; the rows' X goes back to the game.
  await close.click();
  await expect(page).toHaveURL(/\/blobs\/review$/);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/all\?spotlight=/);
});

// The X changes the address and the screen at once (#5034). A deck still on screen under the rows' address took the next
// press of X, which then led nowhere.
test('the X shows the rows, then the game, the moment it is pressed', async ({ page }) => {
  await openDeck(page, longCommand().review_number!);
  await page.getByRole('article', { name: LONG_QUESTION }).waitFor();
  const seen = await page.evaluate(() => {
    const press = () => {
      document.querySelector<HTMLElement>('.review-screen-close')?.click();
      return `${location.pathname} ${document.querySelector('h1')?.textContent ?? ''}`.trim();
    };
    return [press(), press()];
  });
  expect(seen[0]).toBe('/blobs/review Reviews');
  expect(seen[1]).toMatch(/^\/all/);
});

// The inbox as rows: every open question with its first sample, a short title and its state. A tap opens a deck, each
// question keeps its own draft, and swiping the last card answers it.
test('opens questions from the rows, keeps each draft and sends a selected request', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  await installAuthRoutes(page, { signedIn: true });
  await installReviewApi(page);
  await page.goto('/blobs/review');

  const rows = page.getByRole('list', { name: 'Reviews' });
  await expect(rows.getByRole('link')).toHaveCount(3);
  await expect(rows.getByRole('link', { name: 'Pick the Blobs voices, open' })).toBeVisible();
  await expect(rows.getByRole('link', { name: 'Which of these two voices…, open' })).toBeVisible();
  const lookThumb = rows.getByRole('link', { name: 'Pick the Blobs look, open' }).locator('img');
  await expect.poll(() => lookThumb.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  // The glossy surface: the ReportReviewList board's four canvas glows sit behind it, not a flat panel.
  await expect(page.locator('.review-screen .canvas-glow-backdrop span')).toHaveCount(4);
  await capture(page, testInfo, 'rows-open');

  await rows.getByRole('link', { name: 'Pick the Blobs look, open' }).click();
  await expect(page).toHaveURL(/\/blobs\/review\/2$/);
  const look = page.getByRole('article', { name: imageCommand().question });
  await pick(look, 'A');
  await pick(look, 'B');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(rows.getByRole('link', { name: 'Pick the Blobs look, draft' })).toBeVisible();

  await rows.getByRole('link', { name: 'Which of these two voices…, open' }).click();
  await expect(page).toHaveURL(/\/blobs\/review\/3$/);
  const voices = page.getByRole('article', { name: LONG_QUESTION });
  await pick(voices, 'A');
  await dislike(page, voices, 'B', 'Voice 2');
  await voices.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByRole('heading', { name: 'Saved' })).toBeVisible();
  expect(answerBodies).toEqual([
    {
      option_id: 'v1',
      expected_version: 2,
      review: { likes: ['v1'], dislikes: [{ option_id: 'v2' }], reReview: false },
    },
  ]);

  // Back on the rows: the swiped question is sent and the look is still a draft.
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/blobs\/review$/);
  await expect(rows.getByRole('link', { name: 'Which of these two voices…, sent' })).toBeVisible();
  await expect(rows.getByRole('link', { name: 'Pick the Blobs look, draft' })).toBeVisible();
  await capture(page, testInfo, 'rows-after');
});

// A finger drag across the card on screen, far enough to count as a swipe.
// Kevin (#1531): Re-review sits in the note field, unticked, and a ticked box travels with the verdict.
test('ticks Re-review inside the note field and sends it with the answer', async ({ page }, testInfo) => {
  testInfo.setTimeout(120_000);
  await openDeck(page, longCommand().review_number!);
  const card = page.getByRole('article', { name: LONG_QUESTION });
  const toggle = card.getByRole('button', { name: 'Ask for another round' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await capture(page, testInfo, 're-review-unticked');
  await card.getByLabel('Review note').fill('Make the second voice warmer');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await capture(page, testInfo, 're-review-ticked');
  await pick(card, 'A');
  await dislike(page, card, 'B', 'Voice 2');
  await card.getByRole('button', { name: 'Send review' }).click();
  await expect.poll(() => answerBodies.length).toBe(1);
  expect(JSON.stringify(answerBodies[0])).toContain('"reReview":true');
});

// The short link the Executor pushes (#591): the game's slug and the Command's number inside the game.
async function openDeck(page: Page, reviewNumber: number, options: ReviewApiOptions = {}) {
  await installAuthRoutes(page, { signedIn: true });
  await installReviewApi(page, options);
  await page.goto(`/blobs/review/${reviewNumber}`);
}

// The two decks and the answer route the app's own client calls. Media is served from its own origin so the cards have
// real audio and stills to draw.
const voiceTokenTargets: Array<Record<string, unknown>> = [];

// `voice` gives the Commands' job to the signed-in creator and a configured voice host, so the decision offers voice.
// `dropAnswered` takes an answered Command off the open list, so Change has to reopen it from the screen.
// `scenes` lists one scene ticket 570's agent pushed and one only another ticket wrote.
type ReviewApiOptions = { voice?: boolean; dropAnswered?: boolean; scenes?: boolean };

async function installReviewApi(page: Page, options: ReviewApiOptions = {}) {
  const commands = [voiceCommand(), imageCommand(), longCommand()];
  const job = {
    id: imageCommand().job_id!,
    gameId,
    creatorId: 'u1',
    state: 'running',
    plan: { title: 'Pick the Blobs look' },
    aiurIssueNumber: 570,
    updatedAt: '2026-11-07T17:40:00.000Z',
  };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/v1/notifications/stream') {
      return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    }
    if (path === '/api/v1/me') return json(route, { user: { id: 'u1' }, platformRole: 'none', capability: 'creator' });
    if (path === '/api/v1/games/resolve/blobs') {
      return json(route, {
        game: {
          id: gameId,
          ownerId: 'u1',
          title: 'Blobs',
          slug: 'blobs',
          repo: null,
          createdAt: '2026-11-07T17:00:00.000Z',
        },
      });
    }
    if (path === `/api/v1/games/${gameId}/commands`) return json(route, { commands });
    if (options.voice && path === '/api/v1/games')
      return json(route, { games: [{ id: gameId, title: 'Blobs', ownerId: 'u1' }] });
    if (options.voice && path === '/api/v1/jobs') return json(route, { jobs: [job] });
    if (options.voice && path === '/api/v1/voice/token') {
      voiceTokenTargets.push(
        (JSON.parse(route.request().postData() ?? '{}') as { target: Record<string, unknown> }).target,
      );
      return json(route, {
        token: 'vct1.e2e.mac',
        expires_at: '2026-11-08T10:00:00.000Z',
        url: 'wss://voice.example.test/ws/voice',
      });
    }
    if (path === '/api/v1/jobs' || path === '/api/v1/jobs/active') return json(route, { jobs: [] });
    if (path === `/api/v1/games/${gameId}/review-drafts`) return json(route, { drafts: [] });
    if (path.startsWith(`/api/v1/games/${gameId}/review-drafts/`)) {
      draftBodies.push((JSON.parse(route.request().postData() ?? '{}') as { deck: { cards: unknown[] } }).deck);
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/chat/messages')) return json(route, { messages: [], last_seq: 0 });
    if (/\/jobs\/[^/]+\/commands\/[^/]+\/answer$/.test(path)) {
      answerBodies.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
      const answered = commands.findIndex(({ command_id }) => path.includes(`/commands/${command_id}/`));
      if (options.dropAnswered && answered >= 0) commands.splice(answered, 1);
      return authenticatedJson(route, {
        status: 'answered',
        decision_id: 'd_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e73',
        option_id: 'v1',
      });
    }
    if (path.endsWith('/commands/budget')) return json(route, { used: 0, max: 3 });
    if (options.scenes && path === `/api/v1/games/${gameId}/editor/scenes`) {
      const at = '2026-11-23T00:00:00.000Z';
      return json(route, {
        scenes: [
          { id: 'goblin-cave', rev: 4, author: 'kevin', updatedAt: at, ticket: '570', agents: { '570': 3 } },
          { id: 'graveyard', rev: 1, author: 'agent:9', updatedAt: at, ticket: '9', agents: { '9': 1 } },
        ],
      });
    }
    return json(route, { error: 'not_mocked', path }, 404);
  });
  await page.route('**/media.example.test/voices/*.wav', (route) =>
    route.fulfill({ contentType: 'audio/wav', body: WAV }),
  );
  await page.route('**/media.example.test/matrix/*.svg', (route) => {
    const match = /m(\d+)\.svg$/.exec(new URL(route.request().url()).pathname);
    const index = match ? Number(match[1]) - 1 : 0;
    return route.fulfill({ contentType: 'image/svg+xml', body: cardSvg(index) });
  });
}

async function pick(card: Locator, letter: string) {
  await card.getByRole('button', { name: `${letter}, thumbs up` }).click();
}

async function dislike(page: Page, card: Locator, letter: string, label: string, reason?: string) {
  await card.getByRole('button', { name: `Open ${letter}: ${label}` }).click();
  const viewer = page.getByRole('dialog', { name: label });
  await viewer.getByRole('button', { name: `${letter}, thumbs down` }).click();
  if (reason) await viewer.getByLabel(`Note on ${letter}`).fill(reason);
  await viewer.getByRole('button', { name: 'Close' }).click();
}

// A still per visible step, attached to the run so the desktop and phone evidence sits beside the clip Playwright
// records for each test.
async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.waitForTimeout(150);
  const path = testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  await artifactShot(page, { path });
  if (existsSync(path)) await testInfo.attach(`${name}-${testInfo.project.name}`, { path, contentType: 'image/png' });
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}
