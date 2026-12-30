import type { launch } from '@ogm/gm-verify';

import { hostMenuButton } from './qa-host-menu.js';

type Browser = Awaited<ReturnType<typeof launch>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Locator = ReturnType<Page['locator']>;

export type ChatTarget =
  | { surface: 'editor'; gameId: string }
  | { surface: 'game'; gameId: string }
  | { surface: 'executor' }
  | { surface: 'new-game' }
  | { surface: 'ticket'; gameId: string; ticket: string }
  | TerminalChatTarget
  | OpenTaskTarget;

export type TerminalChatTarget = {
  surface: 'ticket';
  gameId: string;
  terminalJob: { id: string; branchId: string; title: string };
};

/** A task that has not finished: its chat is the job's own thread, not a game conversation (#3257). */
export type OpenTaskTarget = { surface: 'ticket'; gameId: string; openJob: { id: string; title: string } };

/** These threads are read as a stream that stays open. */
export const isStreamedChat = (target: ChatTarget) => target.surface === 'new-game' || 'openJob' in target;

export function gameChatScope(target: ChatTarget): { branch: string; job?: string } | undefined {
  if ('terminalJob' in target) return { branch: target.terminalJob.branchId, job: target.terminalJob.id };
  if (target.surface === 'editor' || target.surface === 'game') return { branch: 'main' };
  return undefined;
}

/** New Game Talk has no thread until its page opens a draft, so that surface also needs the draft's ID. */
export function chatSendPath(target: ChatTarget, draftId = ''): string {
  if (target.surface === 'executor') return '/api/v1/me/executor/thread/messages';
  if (target.surface === 'new-game') return `/api/v1/jobs/${encodeURIComponent(`draft:${draftId}`)}/chat`;
  if ('openJob' in target) return `/api/v1/jobs/${encodeURIComponent(target.openJob.id)}/chat`;
  const game = encodeURIComponent(target.gameId);
  if (target.surface === 'editor' || target.surface === 'game' || 'terminalJob' in target)
    return `/api/v1/games/${game}/conversation/messages`;
  return `/api/v1/games/${game}/tickets/${encodeURIComponent(target.ticket)}/conversation`;
}

export function chatHistoryPath(target: ChatTarget): string {
  const path = chatSendPath(target);
  const scope = gameChatScope(target);
  if (!scope) return path;
  const params = new URLSearchParams({ branch: scope.branch });
  if (scope.job !== undefined) params.set('job', scope.job);
  return `${path}?${params}`;
}

/** A history page may add a cursor, but must name the same game conversation. */
export function matchesChatScope(url: URL, target: ChatTarget): boolean {
  const scope = gameChatScope(target);
  if (!scope) return true;
  const branches = url.searchParams.getAll('branch');
  const jobs = url.searchParams.getAll('job');
  return (
    branches.length === 1 &&
    branches[0] === scope.branch &&
    (scope.job === undefined ? jobs.length === 0 : jobs.length === 1 && jobs[0] === scope.job)
  );
}

const ACTION_TIMEOUT = 60_000;
const SETTLE_FRAMES = 3;
const SETTLE_TIMEOUT = 5_000;

/** Waits until the button's box stays the same over a few frames (or five seconds pass): a control that is still
 * growing in, as the composer's Send does after typing, would take a tap aimed at a box it has already left. */
async function settled(button: Locator): Promise<void> {
  await button.evaluate(
    (element, [frames, timeout]) =>
      new Promise<void>((resolve) => {
        // A timer, not a frame, ends the wait: a page that draws no frames must not hold the tap.
        let done = false;
        const finish = () => {
          done = true;
          resolve();
        };
        const timer = setTimeout(finish, timeout);
        let last = '';
        let same = 0;
        const frame = () => {
          if (done) return;
          const { x, y, width, height } = element.getBoundingClientRect();
          const box = `${x},${y},${width},${height}`;
          same = box === last ? same + 1 : 0;
          last = box;
          if (same < frames) requestAnimationFrame(frame);
          else {
            clearTimeout(timer);
            finish();
          }
        };
        requestAnimationFrame(frame);
      }),
    [SETTLE_FRAMES, SETTLE_TIMEOUT] as const,
    { timeout: ACTION_TIMEOUT },
  );
}

/** Real phone input for controls whose animation never reaches Playwright's stable-element state. */
export async function tapChatButton(page: Page, button: Locator): Promise<void> {
  const enabled = button.and(page.locator('button:enabled'));
  await enabled.waitFor({ state: 'visible', timeout: ACTION_TIMEOUT });
  await settled(enabled);
  const box = await enabled.boundingBox({ timeout: ACTION_TIMEOUT });
  const viewport = page.viewportSize();
  if (!box || !viewport || box.width <= 0 || box.height <= 0) throw new Error('chat button is not visible');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (x < 0 || y < 0 || x >= viewport.width || y >= viewport.height) throw new Error('chat button is off-screen');
  await page.touchscreen.tap(x, y);
}

function chatSurfacePath(target: ChatTarget): string {
  switch (target.surface) {
    case 'editor':
      return `/g/${encodeURIComponent(target.gameId)}?mode=edit`;
    case 'game':
      // The play menu itself offers no chat (#3827); the menu on the game's own pages opens it without leaving play mode.
      return `/g/${encodeURIComponent(target.gameId)}/resources?mode=play`;
    case 'executor':
      return '/all';
    case 'new-game':
      return '/new?step=talk';
    case 'ticket':
      if (!('ticket' in target)) return `/all/activity?game=${encodeURIComponent(target.gameId)}`;
      return `/all/activity?ticket=${encodeURIComponent(`${target.gameId}#${target.ticket}`)}`;
  }
}

async function revealJob(page: Page, target: TerminalChatTarget | OpenTaskTarget): Promise<Locator> {
  // The task window, or the plain chat of a job without a ticket.
  const chat = page.locator(':is(.ticket-conversation-dialog, .job-conversation-models) .build-chat-chat');
  if (!(await chat.isVisible())) {
    const [groups, { title }] =
      'openJob' in target
        ? [/^(Needs you|Working|Next)$/u, target.openJob]
        : [/^(Completed|Done today)$/u, target.terminalJob];
    const card = page
      .getByRole('region', { name: groups })
      .getByRole('button')
      .filter({ has: page.getByText(title, { exact: true }) });
    await card.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT });
    await tapChatButton(page, card);
  }
  return chat;
}

export async function openChatSurface(page: Page, origin: string, target: ChatTarget): Promise<Locator> {
  const response = await page.goto(new URL(chatSurfacePath(target), origin).href, {
    waitUntil: 'domcontentloaded',
    timeout: ACTION_TIMEOUT,
  });
  if (!response?.ok()) throw new Error(`${target.surface} chat page returned ${response?.status() ?? 'no response'}`);
  const chat = await revealChatSurface(page, target);
  // The New Game agent speaks first; a message sent before that waits for it.
  if (target.surface === 'new-game')
    await chat.locator('.ogm-message-agent').first().waitFor({ state: 'visible', timeout: ACTION_TIMEOUT });
  return chat;
}

/** Opens the existing chat drawer on the current page, including after a browser reload. */
export async function revealChatSurface(page: Page, target: ChatTarget): Promise<Locator> {
  let chat: Locator;
  const timeout = { timeout: ACTION_TIMEOUT };
  switch (target.surface) {
    case 'editor': {
      chat = page.locator('#edit-chat');
      const bubble = page.locator('button[aria-controls="edit-chat"]');
      // Scene editors render the Chat button in a rail portaled outside the game section.
      const rail = page
        .getByRole('navigation', { name: 'Editor panels' })
        .getByRole('button', { name: 'Chat', exact: true });
      // Panel editors keep the composer visible with the transcript hidden until the rail's Chat button is tapped.
      if (!(await chat.getByRole('log', { name: '', exact: true }).isVisible()))
        await tapChatButton(page, bubble.or(rail).first());
      break;
    }
    case 'game': {
      chat = page.locator('#chat-dock-slot .build-chat-chat');
      if (!(await chat.isVisible())) {
        await tapChatButton(page, hostMenuButton(page));
        await tapChatButton(page, page.getByRole('button', { name: 'Ask for a change', exact: true }));
      }
      break;
    }
    case 'executor': {
      chat = page.getByRole('dialog', { name: 'Executor', exact: true });
      const bar = page.locator('.executor-chat-bar');
      if (!(await chat.isVisible())) {
        await bar.getByRole('button', { name: 'Open the Executor chat', exact: true }).first().click(timeout);
      }
      break;
    }
    case 'new-game':
      chat = page.getByRole('region', { name: 'Scope conversation', exact: true });
      break;
    case 'ticket':
      chat =
        'ticket' in target
          ? page.getByRole('dialog').and(page.locator('.ticket-conversation-dialog'))
          : await revealJob(page, target);
      break;
  }
  await chat.getByRole('log', { name: '', exact: true }).waitFor({ state: 'visible', ...timeout });
  await chat
    .locator('aiur-composer')
    .getByRole('textbox')
    .waitFor({ state: 'visible', ...timeout });
  if (target.surface === 'game' && new URL(page.url()).searchParams.get('mode') !== 'play')
    throw new Error('game chat left play mode');
  return chat;
}
