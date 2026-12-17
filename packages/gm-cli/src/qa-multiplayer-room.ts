import type { Pair, QaPage } from './qa-multiplayer-types.js';

type Game = { id: string; title: string };
const TIMEOUT = 90_000;

/** Only these fixed messages may be included in a report. */
export class RoomFailure extends Error {}

export function fixedQaEmail(email: string | undefined, role: 'maker' | 'player', domain: string): boolean {
  return email?.toLowerCase() === `qa-health-${role}@${domain}`;
}

async function identity(page: QaPage, origin: string, slug: string, role: 'maker' | 'player', domain: string) {
  const me = await page.request.get(new URL('/api/v1/me', origin).href, { maxRedirects: 0, timeout: TIMEOUT });
  const result = me.ok() ? ((await me.json()) as { user?: { id?: string; email?: string } }) : undefined;
  if (!result?.user?.id || !fixedQaEmail(result.user.email, role, domain))
    throw new RoomFailure(`the ${role} session is not the fixed QA account`);
  const response = await page.request.get(new URL(`/api/v1/games/resolve/${encodeURIComponent(slug)}`, origin).href, {
    maxRedirects: 0,
    timeout: TIMEOUT,
  });
  const found = response.ok() ? ((await response.json()) as { game?: Game }) : undefined;
  if (!found?.game?.id || !found.game.title) throw new RoomFailure('the QA account cannot resolve this game');
  return { user: result.user.id, game: found.game };
}

function lobby(page: QaPage, game: Game) {
  return page.getByRole('region', { name: `${game.title} room`, exact: true });
}

async function openMore(page: QaPage) {
  if (await page.getByRole('button', { name: 'Invite', exact: true }).isVisible()) return;
  const more = page.getByRole('button', { name: 'More', exact: true });
  if (!(await more.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await more.click();
}

async function seated(page: QaPage, game: Game, room: string) {
  await page.waitForURL(
    (url) => url.pathname === `/g/${encodeURIComponent(game.id)}` && url.searchParams.get('room') === room,
  );
  await page.locator('.game-frame iframe').waitFor();
  const players = lobby(page, game).getByRole('list', { name: 'Players' }).getByRole('listitem');
  await players.nth(1).waitFor();
  if ((await players.count()) !== 2) throw new RoomFailure('the room must contain exactly two players');
}

/** An invite may name production even when the API serves the preview; use only its opaque path. */
export function inviteOnOrigin(raw: unknown, origin: string): string {
  if (typeof raw !== 'string') throw new RoomFailure('invalid room invite');
  const source = new URL(raw);
  if (!/^\/join\/[A-Za-z0-9_-]+$/u.test(source.pathname) || source.search || source.hash)
    throw new RoomFailure('invalid room invite');
  return new URL(source.pathname, origin).href;
}

async function createRoom(host: QaPage, origin: string, game: Game) {
  const response = await host.goto(new URL(`/g/${encodeURIComponent(game.id)}?mode=play`, origin).href, {
    waitUntil: 'domcontentloaded',
    timeout: TIMEOUT,
  });
  if (!response?.ok()) throw new RoomFailure('game did not open');
  await host.locator('.game-frame iframe').waitFor();
  await openMore(host);
  const [invite] = await Promise.all([
    host.waitForResponse((entry) => {
      const url = new URL(entry.url());
      return (
        url.origin === origin &&
        /^\/api\/v1\/rooms\/[^/]+\/invites$/u.test(url.pathname) &&
        entry.request().method() === 'POST'
      );
    }),
    host.getByRole('button', { name: 'Invite', exact: true }).click(),
  ]);
  if (invite.status() !== 201) throw new RoomFailure('room invite failed');
  const room = decodeURIComponent(new URL(invite.url()).pathname.split('/')[4]!);
  const body = (await invite.json()) as { url?: string };
  return { room, link: inviteOnOrigin(body.url, origin) };
}

export async function joinMultiplayerRoom(
  pages: Pair<QaPage>,
  origin: string,
  slug: string,
  domain: string,
): Promise<void> {
  const [host, peer] = pages;
  const [maker, player] = await Promise.all([
    identity(host, origin, slug, 'maker', domain),
    identity(peer, origin, slug, 'player', domain),
  ]);
  if (maker.user === player.user || maker.game.id !== player.game.id)
    throw new RoomFailure('distinct QA accounts and one game are required');
  const { room, link } = await createRoom(host, origin, maker.game);
  const response = await peer.goto(link, { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
  if (!response?.ok()) throw new RoomFailure('room invite did not open');
  await Promise.all(pages.map((page) => seated(page, maker.game, room)));
  // Entering the room can dismiss the Invite dialog before either player is seated.
  const closeInvite = host
    .getByRole('dialog', { name: 'Invite', exact: true })
    .getByRole('button', { name: 'Close', exact: true });
  if (await closeInvite.isVisible()) await closeInvite.click();
  await Promise.all(
    pages.map(async (page) => {
      const button = lobby(page, maker.game).getByRole('button', { name: 'Ready', exact: true });
      await button.click();
      await button.and(page.locator('[aria-pressed="true"]')).waitFor();
    }),
  );
  await lobby(host, maker.game).getByRole('button', { name: 'Start', exact: true }).click();
  await Promise.all(pages.map((page) => lobby(page, maker.game).waitFor({ state: 'hidden' })));
}
