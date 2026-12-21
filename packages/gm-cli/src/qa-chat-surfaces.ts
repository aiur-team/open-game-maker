import type { launch } from '@ogm/gm-verify';

type Browser = Awaited<ReturnType<typeof launch>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Locator = ReturnType<Page['locator']>;

export type ChatTarget =
  | { surface: 'editor'; gameId: string }
  | { surface: 'game'; gameId: string }
  | { surface: 'executor' }
  | { surface: 'ticket'; gameId: string; ticket: string };

export function chatSendPath(target: ChatTarget): string {
  if (target.surface === 'executor') return '/api/v1/me/executor/thread/messages';
  const game = encodeURIComponent(target.gameId);
  if (target.surface === 'editor' || target.surface === 'game') return `/api/v1/games/${game}/conversation/messages`;
  return `/api/v1/games/${game}/tickets/${encodeURIComponent(target.ticket)}/conversation`;
}

const ACTION_TIMEOUT = 60_000;

/** Real phone input for controls whose animation never reaches Playwright's stable-element state. */
export async function tapChatButton(page: Page, button: Locator): Promise<void> {
  const enabled = button.and(page.locator('button:enabled'));
  await enabled.waitFor({ state: 'visible', timeout: ACTION_TIMEOUT });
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
      return `/g/${encodeURIComponent(target.gameId)}?mode=play`;
    case 'executor':
      return '/all';
    case 'ticket':
      return `/all/activity?ticket=${encodeURIComponent(`${target.gameId}#${target.ticket}`)}`;
  }
}

export async function openChatSurface(page: Page, origin: string, target: ChatTarget): Promise<Locator> {
  const response = await page.goto(new URL(chatSurfacePath(target), origin).href, {
    waitUntil: 'domcontentloaded',
    timeout: ACTION_TIMEOUT,
  });
  if (!response?.ok()) throw new Error(`${target.surface} chat page returned ${response?.status() ?? 'no response'}`);
  return revealChatSurface(page, target);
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
        await tapChatButton(page, page.getByRole('button', { name: 'Menu', exact: true }));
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
    case 'ticket':
      chat = page.getByRole('dialog').and(page.locator('.ticket-conversation-dialog'));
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
