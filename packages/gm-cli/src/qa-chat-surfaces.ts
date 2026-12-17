import type { launch } from '@ogm/gm-verify';

type Browser = Awaited<ReturnType<typeof launch>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type Locator = ReturnType<Page['locator']>;

export type ChatTarget =
  | { surface: 'editor'; gameId: string }
  | { surface: 'executor' }
  | { surface: 'ticket'; gameId: string; ticket: string };

const ACTION_TIMEOUT = 60_000;

function chatSurfacePath(target: ChatTarget): string {
  switch (target.surface) {
    case 'editor':
      return `/g/${encodeURIComponent(target.gameId)}?mode=edit`;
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
      if (!(await chat.isVisible())) await bubble.or(rail).first().click(timeout);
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
  return chat;
}
