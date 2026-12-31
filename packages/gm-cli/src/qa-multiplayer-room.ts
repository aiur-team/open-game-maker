import type { QaRole } from './qa-multiplayer-config.js';
import type { MultiplayerJourney, QaPage, Seating } from './qa-multiplayer-types.js';

export type Game = { id: string; title: string; lobbyInGame?: boolean };
const TIMEOUT = 90_000;

/** Only these fixed messages may be included in a report. */
export class RoomFailure extends Error {}

export function fixedQaEmail(email: string | undefined, role: QaRole, domain: string): boolean {
  return email?.toLowerCase() === `qa-health-${role}@${domain}`;
}

async function identity(page: QaPage, origin: string, slug: string, role: QaRole, domain: string) {
  const read = async <T>(path: string): Promise<T | undefined> => {
    const url = new URL(`/api/v1/${path}`, origin).href;
    const response = await page.request.get(url, { maxRedirects: 0, timeout: TIMEOUT });
    return response.ok() ? ((await response.json()) as T) : undefined;
  };
  const me = await read<{ user?: { id?: string; email?: string } }>('me');
  if (!me?.user?.id || !fixedQaEmail(me.user.email, role, domain))
    throw new RoomFailure(`the ${role} session is not the fixed QA account`);
  const found = await read<{ game?: Game }>(`games/resolve/${encodeURIComponent(slug)}`);
  if (!found?.game?.id || !found.game.title) throw new RoomFailure('the QA account cannot resolve this game');
  const details = await read<Game>(`games/${encodeURIComponent(found.game.id)}`);
  return { user: me.user.id, game: { ...found.game, ...(details?.lobbyInGame ? { lobbyInGame: true } : {}) } };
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
  /* The game's own lobby has no list that every game shares: the journey's `start` waits for the players. */
  if (game.lobbyInGame) return;
  const players = lobby(page, game).getByRole('list', { name: 'Players' }).getByRole('listitem');
  await players.nth(1).waitFor();
  if ((await players.count()) !== 2) throw new RoomFailure('the room must contain exactly two players');
}

/** An invite may name production even when the API serves the preview; use only its opaque path. */
export function inviteOnOrigin(raw: unknown, origin: string): string {
  if (typeof raw !== 'string') throw new RoomFailure('invalid room invite');
  const source = new URL(raw);
  if (!/^\/(?:[a-z0-9-]+\/)?join\/[A-Za-z0-9_-]+$/u.test(source.pathname) || source.search || source.hash)
    throw new RoomFailure('invalid room invite');
  return new URL(source.pathname, origin).href;
}

function playUrl(origin: string, game: Game) {
  return new URL(`/g/${encodeURIComponent(game.id)}?mode=play`, origin).href;
}

async function createRoom(host: QaPage, origin: string, game: Game) {
  const response = await host.goto(playUrl(origin, game), { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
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

/** Ready these players and let the host press Start once, in whichever lobby they wait in. */
export async function startMatch(
  pages: QaPage[],
  game: Game,
  journey: MultiplayerJourney,
  { players, first }: Seating,
): Promise<void> {
  if (journey.enter || game.lobbyInGame) {
    if (!journey.start) throw new RoomFailure("this journey cannot start a match in the game's own lobby");
    return journey.start(pages, { players, host: first === 0 });
  }
  await Promise.all(
    pages.map(async (page) => {
      const button = lobby(page, game).getByRole('button', { name: 'Ready', exact: true });
      await button.click();
      await button.and(page.locator('[aria-pressed="true"]')).waitFor();
    }),
  );
  await lobby(pages[0]!, game).getByRole('button', { name: 'Start', exact: true }).click();
  await Promise.all(pages.map((page) => lobby(page, game).waitFor({ state: 'hidden' })));
}

export type RoomOptions = Seating & {
  origin: string;
  slug: string;
  accountDomain: string;
  journey: MultiplayerJourney;
  roles: readonly QaRole[];
  /** The code of a room that another machine created. */
  code?: string;
  /** Hand the code of the room created here to the players on another machine. */
  share?(code: string): void;
  /** Hears each step of the setup as it begins, so a failed run can say where it stopped. */
  step?(name: string): void;
};

/** The host creates a room in the app and the other player opens its invite. The game then deals both its default mode. */
async function joinByInvite(
  [host, peer]: QaPage[],
  origin: string,
  game: Game,
  step: (name: string) => void,
): Promise<void> {
  step('create the room');
  const { room, link } = await createRoom(host!, origin, game);
  step('open the invite');
  const response = await peer!.goto(link, { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
  if (!response?.ok()) throw new RoomFailure('room invite did not open');
  step('seat both players');
  await Promise.all([host!, peer!].map((page) => seated(page, game, room)));
  step('close the invite');
  // Entering the room can dismiss the Invite dialog before either player is seated.
  const closeInvite = host!
    .getByRole('dialog', { name: 'Invite', exact: true })
    .getByRole('button', { name: 'Close', exact: true });
  if (await closeInvite.isVisible()) await closeInvite.click();
  step('resume from the menu');
  /* The invite is reached through the game menu, which pauses the room for both seats while it stays open. */
  const resume = host!.getByRole('button', { name: 'Resume', exact: true });
  if (!(await resume.isVisible())) return;
  await resume.click();
  await resume.waitFor({ state: 'hidden' });
}

export async function joinMultiplayerRoom(pages: QaPage[], options: RoomOptions): Promise<Game> {
  const {
    origin,
    slug,
    accountDomain,
    journey,
    roles,
    players,
    first,
    code,
    share = () => {},
    step = () => {},
  } = options;
  step('check the accounts');
  const found = await Promise.all(
    pages.map((page, index) => identity(page, origin, slug, roles[index]!, accountDomain)),
  );
  const game = found[0]!.game;
  if (new Set(found.map(({ user }) => user)).size !== pages.length || found.some((one) => one.game.id !== game.id))
    throw new RoomFailure('distinct QA accounts and one game are required');
  if (journey.enter) {
    step('enter the room');
    await journey.enter(pages, { url: playUrl(origin, game), first, share, ...(code ? { code } : {}) });
    await pages[0]!.waitForURL((url) => url.searchParams.has('room'));
    const room = new URL(pages[0]!.url()).searchParams.get('room');
    await Promise.all(pages.map((page) => page.waitForURL((url) => url.searchParams.get('room') === room)));
  } else if (players === 2 && pages.length === 2) await joinByInvite(pages, origin, game, step);
  else throw new RoomFailure('this journey seats only two players on one machine');
  step('ready and start');
  await startMatch(pages, game, journey, options);
  return game;
}
