import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { VoiceTokenRequest, VoiceTokenResponse } from '@ogm/contracts';

import { qaAppCookie } from './qa-app-routes.js';
import { UNFINISHED_GAME } from './qa-chat-access.js';
import { newChatWork, type ChatWork } from './qa-chat-audit.js';
import {
  chatSendPath,
  gameChatScope,
  isStreamedChat,
  matchesChatScope,
  openChatSurface,
  revealChatSurface,
  tapChatButton,
  type ChatTarget,
} from './qa-chat-surfaces.js';
import { isPublicAppOrigin } from './qa-origin.js';
import { IPHONE_UA } from './qa-voice-e2e.js';
import { checkEditorVoice, prepareEditorVoice, isEditorVoicePhrase } from './qa-editor-voice.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type BrowserContext = Awaited<ReturnType<Browser['newContext']>>;
type Page = Awaited<ReturnType<BrowserContext['newPage']>>;
type Locator = ReturnType<Page['locator']>;
type Route = Parameters<Parameters<BrowserContext['route']>[1]>[0];

const PHONE = { width: 390, height: 844 };
const REPLY_TIMEOUT_MS = 60_000;
/** The public app's proxy drops a request after about 26 s, while the agent goes on answering (#3257). */
export const PROXY_LIMIT_MS = 26_000;
/** Time for the API to store the question, and then for older history reads to end. Most answers take longer. */
const STORE_MS = 1_000;
const NEW_DRAFT = '/api/v1/game-drafts';
const SETUP_POSTS = new Set([
  '/api/v1/analytics/events',
  '/api/v1/artifacts/access',
  '/api/v1/artifacts/frame-bindings',
  '/api/v1/artifacts/frame-bindings/renew',
  '/api/v1/telemetry/client-events',
]);

type Config = {
  origin: string;
  sha: string;
  target: ChatTarget;
  cookie: { name: string; value: string };
  out: string;
  publicOrigins?: readonly string[];
  historyTimeoutMs?: number;
  voice?: boolean;
  /** Cut the send after this long, as the public app's proxy does to a slow answer. */
  proxyLimitMs?: number;
  /** Whether the API has stored the question. A cut waits for this. */
  stored?: (question: string) => boolean;
  /** Release the draft that New Game Talk opened. */
  closeDraft?: (draftId: string) => Promise<void>;
  snapshot: () => Promise<ChatWork>;
  checkDeployment: () => Promise<void>;
  encode: (webm: string, mp4: string, start: number) => void;
};

export { chatSendPath } from './qa-chat-surfaces.js';

/** Mounting a live-voice composer probes a token; this does not open a call. */
function isVoiceProbe(target: ChatTarget, body: unknown): boolean {
  const request = VoiceTokenRequest.safeParse(body);
  if (!request.success || request.data.executor_point || request.data.executor_resume) return false;
  const voice = request.data.target;
  if (target.surface === 'executor') return voice.kind === 'executor' && !voice.session_id;
  if (target.surface === 'new-game') return voice.kind === 'scope';
  if ('openJob' in target)
    return (voice.kind === 'build' || voice.kind === 'edit') && voice.job_id === target.openJob.id;
  const scope = gameChatScope(target);
  if (scope)
    return voice.kind === 'game_conversation' && voice.game_id === target.gameId && voice.branch_id === scope.branch;
  return (
    'ticket' in target &&
    voice.kind === 'ticket' &&
    !voice.daemon &&
    voice.game_id === target.gameId &&
    voice.ticket === target.ticket
  );
}

/** Only the selected thread can receive the one probe, even if a legacy composer tries to admit a job. */
export function chatWriteGuard(origin: string, target: ChatTarget, prompt: string, sha: string, voice = false) {
  const gameConversation = gameChatScope(target) !== undefined;
  let armed = false;
  let draftId: string | undefined;
  return {
    get path() {
      return chatSendPath(target, draftId);
    },
    get draftId() {
      return draftId;
    },
    prompt,
    blocked: new Set<string>(),
    arm() {
      armed = true;
    },
    talkIn(id: string) {
      draftId = id;
    },
    allow(method: string, url: URL, body: unknown, build: string | null) {
      if (url.origin !== origin) return false;
      if (method === 'POST' && SETUP_POSTS.has(url.pathname)) return true;
      if (method === 'POST' && url.pathname === '/api/v1/voice/token') return isVoiceProbe(target, body);
      if (voice && method === 'POST' && url.pathname === '/api/v1/voice/dictation-token') {
        const request = VoiceTokenRequest.safeParse(body);
        const dictation =
          request.success && !request.data.executor_point && !request.data.executor_resume && request.data.target;
        return Boolean(
          dictation &&
          gameConversation &&
          'gameId' in target &&
          dictation.kind === 'edit' &&
          dictation.game_id === target.gameId &&
          !dictation.job_id,
        );
      }
      // One draft holds the whole check: opening another after the refresh means Talk lost the conversation.
      if (target.surface === 'new-game' && method === 'POST' && url.pathname === NEW_DRAFT)
        return draftId === undefined;
      // The app keeps the maker's unfinished New Game for their other devices (#5135).
      if (target.surface === 'new-game' && method === 'PUT' && url.pathname === UNFINISHED_GAME) return true;
      if (target.surface === 'editor' || target.surface === 'game') {
        const game = `/api/v1/games/${encodeURIComponent(target.gameId)}`;
        const lease = `${game}/branches/main/lease`;
        if (url.pathname === lease && (method === 'POST' || method === 'DELETE')) return true;
        if (
          method === 'POST' &&
          [
            `${lease}/heartbeat`,
            `${game}/saves/lease`,
            `${game}/saves/lease/heartbeat`,
            `${game}/play`,
            `${game}/play-events`,
          ].includes(url.pathname)
        )
          return true;
        // Playing a published QA game may autosave before the player opens the menu.
        if (target.surface === 'game' && method === 'PUT' && url.pathname === `${game}/saves/auto`) return true;
      }
      const key = gameConversation ? 'message' : 'text';
      if (
        armed &&
        build === sha &&
        method === 'POST' &&
        url.pathname === this.path &&
        matchesChatScope(url, target) &&
        body &&
        typeof body === 'object' &&
        key in body &&
        (voice
          ? isEditorVoicePhrase((body as Record<string, unknown>)[key])
          : (body as Record<string, unknown>)[key] === prompt)
      ) {
        armed = false;
        return true;
      }
      return false;
    },
  };
}

/** The API receives the question just before the limit, so its answer comes after the browser has lost the request. */
async function cutLikeProxy(route: Route, limitMs: number, stored: () => boolean) {
  await sleep(limitMs - 2 * STORE_MS);
  // A busy API can need longer to store it. A repeat carries the same request ID, so it asks nothing twice.
  for (let tries = 0; tries < 10; tries++) {
    await Promise.all([route.fetch({ maxRedirects: 0, timeout: STORE_MS }).catch(() => undefined), sleep(STORE_MS)]);
    if (stored()) break;
  }
  // A history read from before the question must end first, as it has long before the real limit.
  await sleep(STORE_MS);
  return route.fulfill({ status: 504 });
}

/** Holds the browser to what the check allows, and returns how to close it. */
export async function protectPreview(
  context: BrowserContext,
  config: Pick<Config, 'origin' | 'target' | 'voice' | 'publicOrigins' | 'proxyLimitMs' | 'stored'>,
  guard: ReturnType<typeof chatWriteGuard>,
) {
  let closing = false;
  const voiceSockets = new Set<string>();
  const allowedVoice = new Set<string>();
  await context.routeWebSocket(
    (url) => url.pathname === '/ws/voice' || voiceSockets.has(`${url.origin}${url.pathname}`),
    (socket) => {
      if (config.voice && allowedVoice.delete(socket.url())) {
        socket.connectToServer();
        return;
      }
      guard.blocked.add('voice call');
      socket.close();
    },
  );
  await context.route('**/*', async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    if (isPublicAppOrigin(url.origin, config.publicOrigins)) {
      guard.blocked.add('public app request');
      return route.abort('blockedbyclient');
    }
    const previewRead =
      method === 'GET' &&
      url.origin === config.origin &&
      (request.isNavigationRequest() ||
        // A stream stays open, so it cannot be fetched whole.
        (url.pathname === guard.path && !isStreamedChat(config.target)) ||
        url.pathname === '/api/v1/me');
    const apiWrite = url.pathname.startsWith('/api/v1/') && !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (!previewRead && !apiWrite) return route.continue();
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      // The only write accepted by this check is a JSON chat turn.
    }
    if (previewRead || guard.allow(method, url, body, await request.headerValue('x-ogm-web-build').catch(() => null))) {
      if (config.proxyLimitMs && method === 'POST' && url.pathname === guard.path)
        return cutLikeProxy(route, config.proxyLimitMs, () => config.stored?.(guard.prompt) ?? true);
      // Playwright only routes the first request in a redirect chain.
      const response = await route.fetch({ maxRedirects: 0, timeout: REPLY_TIMEOUT_MS }).catch(() => undefined);
      // The app sends its notes a second late; one that the check cuts off by closing the browser was not blocked (#5060).
      if (!response && closing) return;
      if (response && (response.status() < 300 || response.status() >= 400)) {
        if (['/api/v1/voice/token', '/api/v1/voice/dictation-token'].includes(url.pathname) && response.ok()) {
          const token = VoiceTokenResponse.safeParse(await response.json().catch(() => undefined));
          if (token.success) {
            const endpoint = new URL(token.data.url);
            voiceSockets.add(`${endpoint.origin}${endpoint.pathname}`);
            if (config.voice && !isPublicAppOrigin(endpoint.origin, config.publicOrigins)) {
              endpoint.searchParams.set('token', token.data.token);
              allowedVoice.add(endpoint.href);
            }
          }
        }
        if (url.pathname === NEW_DRAFT && response.ok())
          guard.talkIn(((await response.json()) as { draftId: string }).draftId);
        return route.fulfill({ response });
      }
    }
    guard.blocked.add(`${method} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });
  return () => {
    closing = true;
    return context.close();
  };
}

async function expectTurn(thread: Locator, prompt: string, marker: string, timeout: number) {
  const journal = thread.getByRole('log', { name: '', exact: true });
  // A reply can name the marker in more than one paragraph.
  const reply = journal.locator('.ogm-message-agent').getByText(marker).first();
  await Promise.all([
    journal.getByText(prompt, { exact: true }).waitFor({ state: 'visible', timeout }),
    reply.waitFor({ state: 'visible', timeout }),
  ]);
  return reply;
}

/** Playwright calls a message visible even below the thread's last line, or before its chat has faded in (#3257). */
async function expectOnScreen(reply: Locator) {
  const shown = await reply.evaluate(async (row) => {
    const log = row.closest('[role=log]')!;
    const fadedIn = (element: Element | null): boolean =>
      !element || (getComputedStyle(element).opacity === '1' && fadedIn(element.parentElement));
    // A fade starts when the browser draws its next frame, which can take a busy host seconds.
    await new Promise(requestAnimationFrame);
    const until = performance.now() + 5_000;
    for (;;) {
      const { top, bottom } = log.getBoundingClientRect();
      const end = row.getBoundingClientRect().bottom;
      if (end > top && end <= bottom + 1 && fadedIn(row)) return true;
      if (performance.now() > until) return false;
      await new Promise(requestAnimationFrame);
    }
  });
  if (!shown) throw new Error('the reply cannot be seen in the thread');
}

async function checkTurn(
  page: Page,
  config: Config,
  guard: ReturnType<typeof chatWriteGuard>,
  prompt: string,
  marker: string,
  still: (name: string) => Promise<void>,
) {
  const thread = await openChatSurface(page, config.origin, config.target);
  await thread.locator('aiur-composer').getByRole('textbox').fill(prompt, { timeout: REPLY_TIMEOUT_MS });
  // The thread may still show an older failed turn, so look only below the question being sent.
  let calledLost = false;
  if (config.proxyLimitMs)
    void thread
      .getByRole('log', { name: '', exact: true })
      .getByText(prompt, { exact: true })
      .locator('xpath=ancestor-or-self::*[parent::*[@role="log"]]/following-sibling::*[@role="alert"]')
      .first()
      .waitFor({ state: 'visible', timeout: REPLY_TIMEOUT_MS })
      .then(
        () => (calledLost = true),
        () => undefined,
      );
  guard.arm();
  const started = Date.now();
  const [sent] = await Promise.all([
    page.waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return (
          url.origin === config.origin &&
          url.pathname === guard.path &&
          matchesChatScope(url, config.target) &&
          response.request().method() === 'POST'
        );
      },
      { timeout: REPLY_TIMEOUT_MS },
    ),
    tapChatButton(page, thread.locator('aiur-composer').getByRole('button', { name: 'Send', exact: true })),
  ]);
  if (!sent.ok() && !config.proxyLimitMs) throw new Error(`chat send returned HTTP ${sent.status()}`);
  const reply = await expectTurn(thread, prompt, marker, Math.max(1, REPLY_TIMEOUT_MS - (Date.now() - started)));
  if (calledLost) throw new Error('the app called the message lost while the agent was still answering');
  const replyMs = Date.now() - started;
  if (replyMs > REPLY_TIMEOUT_MS) throw new Error('reply exceeded 60 seconds');
  await expectOnScreen(reply);
  await still('reply');
  const historyTimeout = config.historyTimeoutMs ?? REPLY_TIMEOUT_MS;
  const history = page
    .waitForResponse(
      (response) => {
        const url = new URL(response.url());
        return (
          response.ok() &&
          url.origin === config.origin &&
          url.pathname === guard.path &&
          matchesChatScope(url, config.target) &&
          response.request().method() === 'GET'
        );
      },
      { timeout: historyTimeout },
    )
    .catch(() => {
      throw new Error('the refreshed page did not read the thread');
    });
  const [reopened] = await Promise.all([
    (async () => {
      const reload = await page.reload({ waitUntil: 'domcontentloaded', timeout: REPLY_TIMEOUT_MS });
      if (!reload?.ok()) throw new Error('the chat page did not reload');
      return revealChatSurface(page, config.target);
    })(),
    history,
  ]);
  const kept = await expectTurn(reopened, prompt, marker, historyTimeout).catch(() => {
    throw new Error('refreshed thread is missing the question or agent reply');
  });
  await expectOnScreen(kept);
  await still('history');
  return replyMs;
}

function failureMessage(error: unknown, cookie: string) {
  const message = error instanceof Error ? error.message.split('\n')[0]! : 'chat check failed';
  return message.replaceAll(cookie, '<redacted>');
}

/** A question whose answer has the marker in it. */
function questionFor(target: ChatTarget, marker: string) {
  if ('terminalJob' in target)
    return `Just a question, please don't retry or change anything. Can you explain how this task ended? Include ${marker} in your reply.`;
  if ('openJob' in target)
    return `Just a question, please don't change anything. Has this task started yet? Include ${marker} in your reply.`;
  // New Game's designer often declines to repeat a code, but it always knows what its game is called (#3257).
  if (target.surface === 'new-game') return `I'm calling this game ${marker}. What did I name it?`;
  return `Can you read this message? Please reply with just ${marker}.`;
}

export async function chatE2e(browser: Browser, config: Config) {
  const videoDir = join(config.out, '.recording');
  await mkdir(videoDir, { recursive: true, mode: 0o700 });
  const context = await browser.newContext({
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    userAgent: IPHONE_UA,
    serviceWorkers: 'block',
    recordVideo: { dir: videoDir, size: PHONE },
  });
  const failures: string[] = [];
  const stills: string[] = [];
  const fail = (error: unknown) => failures.push(failureMessage(error, config.cookie.value));
  const marker = `QA-${randomUUID()}`;
  const prompt = questionFor(config.target, marker);
  const guard = chatWriteGuard(config.origin, config.target, prompt, config.sha, config.voice);
  let before: ChatWork | undefined;
  let work: ReturnType<typeof newChatWork> | undefined;
  let webm: string | undefined;
  let mp4: string | undefined;
  let replyMs: number | undefined;
  let page: Page | undefined;
  let close = () => context.close();
  const still = async (name: string) => {
    const path = join(config.out, `${name}.png`);
    await page!.screenshot({ path, timeout: 10_000 });
    stills.push(path);
  };
  try {
    await context.addCookies([qaAppCookie(config.origin, config.cookie.name, config.cookie.value)]);
    if (config.voice) await prepareEditorVoice(context);
    close = await protectPreview(context, config, guard);
    before = await config.snapshot();
    page = await context.newPage();
    webm = await page.video()?.path();
    if (!webm) throw new Error('browser recording is missing');
    replyMs = config.voice
      ? await checkEditorVoice(page, config, guard.arm, still)
      : await checkTurn(page, config, guard, prompt, marker, still);
  } catch (error) {
    fail(error);
    if (page) await still('failure').catch(fail);
  } finally {
    await close().catch(fail);
  }
  if (guard.draftId) await config.closeDraft?.(guard.draftId).catch(fail);
  if (guard.blocked.size) failures.push(`browser requests blocked: ${[...guard.blocked].join(', ')}`);
  await config.checkDeployment().catch(fail);
  if (webm) {
    try {
      const file = join(config.out, 'chat.mp4');
      config.encode(webm, file, 0);
      mp4 = file;
    } catch {
      failures.push('MP4 encoding failed');
    }
  }
  if (before) {
    try {
      work = newChatWork(before, await config.snapshot());
      if (work.jobs || work.tickets) throw new Error(`new work appeared: ${work.jobs} jobs, ${work.tickets} tickets`);
    } catch (error) {
      fail(error);
    }
  }
  const result = {
    ok: failures.length === 0,
    surface: config.target.surface,
    ...(config.voice ? { voice: true } : {}),
    ...(config.proxyLimitMs ? { cutAtMs: config.proxyLimitMs } : {}),
    ...('terminalJob' in config.target ? { terminalJobId: config.target.terminalJob.id } : {}),
    ...('openJob' in config.target ? { openJobId: config.target.openJob.id } : {}),
    sha: config.sha,
    replyMs,
    work,
    stills,
    mp4,
    failures,
  };
  await writeFile(join(config.out, 'chat-e2e.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  return result;
}
