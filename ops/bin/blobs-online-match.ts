// The seven steps of the online Blobs check, each through the app as two players take it.
import { gameFrame, install, rematch, seated, start } from '../../skills/gm-qa/journeys/two-accounts/blobs.mjs';
import { followAttack, type Look } from './blobs-online-attack.ts';
import type { Link } from './blobs-online-link.ts';
import { agreement, hands, openFrame, press, received, view, type Player, type View } from './blobs-online-play.ts';
import { Blocked, Fault, Late, Spent } from './blobs-online-report.ts';

type Page = import('playwright').Page;
export type Game = { id: string; title: string };
export type Match = {
  app: string;
  game: Game;
  a: Player;
  b: Player;
  link: Link;
  /** The run's own time limit, epoch ms. */
  deadline: number;
  /** How many times longer than usual every wait is. */
  patience: number;
  /** The room's address and the link that the lobby's Copy button gave. */
  room: string;
  invite: string;
  playing: boolean;
};

const DROP_MS = 10_000;
const seconds = (ms: number) => Math.round(ms / 1000);

/** Wait until `probe` finds nothing missing. It returns what it sees instead, in words that may be published. */
async function until(match: Match, expected: string, ms: number, probe: () => Promise<string | undefined>) {
  const started = Date.now();
  const patient = started + ms * match.patience;
  const end = Math.min(patient, match.deadline);
  for (;;) {
    const seen = await probe();
    if (seen === undefined) return seconds(Date.now() - started);
    if (Date.now() >= end) throw new Late(expected, seen, seconds(Date.now() - started), end < patient);
    await match.a.page.waitForTimeout(250);
  }
}

const both = (match: Match) => [match.a, match.b] as const;
const views = (match: Match) => Promise.all(both(match).map(view)) as Promise<[View, View]>;
const roomOf = (page: Page) => new URL(page.url()).searchParams.get('room') ?? '';
const describe = ({ name }: Player, { screen, connection, board }: View) =>
  `${name}: ${screen ?? (board ? 'board' : 'no board')}${connection ? `, ${connection}` : ''}`;

/** Both players look at a running round. */
const roundOn = (match: Match, expected: string, ms: number) =>
  until(match, expected, ms, async () => {
    const seen = await views(match);
    const ready = seen.every(({ screen, connection, board }) => screen === null && !connection && board);
    return ready
      ? undefined
      : both(match)
          .map((player, i) => describe(player, seen[i]!))
          .join('; ');
  });

/** What the app says to a player it keeps out of the room. */
async function refusal(page: Page): Promise<string | undefined> {
  const said = page.getByText(
    /seat is taken|Room is full|Room ended|Link expired|Ask for a new link|Not allowed|Could not join/iu,
  );
  return (await said
    .first()
    .isVisible()
    .catch(() => false))
    ? (await said.first().innerText()).trim()
    : undefined;
}

/** Blobs shows its own lobby, so the app's room panel must stay away. */
async function onlyOneLobby(match: Match): Promise<void> {
  for (const { name, page } of both(match))
    if (await page.getByRole('region', { name: `${match.game.title} room`, exact: true }).isVisible())
      throw new Fault(`expected Blobs' own lobby only; ${name} also sees the app's room panel`);
}

export async function createAndCopy(match: Match): Promise<string> {
  const { page } = match.a;
  await install(page.context());
  await install(match.b.page.context());
  await page.goto(new URL(`/g/${encodeURIComponent(match.game.id)}?mode=play`, match.app).href, {
    waitUntil: 'domcontentloaded',
  });
  await page.locator('.game-frame iframe').waitFor();
  const frame = await gameFrame(page);
  for (const name of ['Play', 'Online', 'Blobs', 'Ready'])
    await frame.getByRole('button', { name, exact: true }).click();
  const [invite] = await Promise.all([
    page.waitForResponse(
      (response) =>
        /^\/api\/v1\/rooms\/[^/]+\/invites$/u.test(new URL(response.url()).pathname) &&
        response.request().method() === 'POST',
    ),
    frame.getByRole('button', { name: 'Create room', exact: true }).click(),
  ]);
  if (invite.status() === 429) throw new Spent('the QA account has no room invitations left today');
  if (invite.status() !== 201) throw new Fault(`expected a new room; the app answered ${invite.status()}`);
  await seated(page, 1);
  match.room = roomOf(page);
  await frame.getByRole('button', { name: 'Copy room link', exact: true }).click();
  /* Paste into an empty page, as into a message: that reads the real clipboard, not what the button says it did. */
  const message = await page.context().newPage();
  await message.setContent('<textarea autofocus></textarea>');
  await message.locator('textarea').click();
  await message.keyboard.press('ControlOrMeta+V');
  const pasted = (await message.locator('textarea').inputValue()).trim();
  await message.close();
  if (!pasted) throw new Fault('expected the room link on the clipboard; it was empty');
  if (!URL.canParse(pasted) || !/^\/(?:[\w-]+\/)?join\/[\w-]+$/u.test(new URL(pasted).pathname))
    throw new Fault('expected the room link on the clipboard; it held something else');
  const origin = new URL(pasted).origin;
  /* A room made on the preview may name the public app. Only the invitation itself is used, on the app under test. */
  match.invite = new URL(new URL(pasted).pathname, match.app).href;
  return origin === match.app
    ? 'the clipboard holds the link'
    : 'the clipboard holds the link, for another app address';
}

export async function joinByLink(match: Match): Promise<string> {
  const { a, b } = match;
  await b.page.goto(match.invite, { waitUntil: 'domcontentloaded' });
  await until(match, 'both players in one lobby', 90_000, async () => {
    const said = await refusal(b.page);
    if (said) throw new Fault(`expected B in the room; the app said "${said}"`);
    if (roomOf(b.page) !== match.room) return 'B is not in the room';
    const counts = await Promise.all(both(match).map(({ page }) => lobbyNames(page)));
    return counts.every(({ length }) => length === 2)
      ? undefined
      : `${counts[0]!.length} and ${counts[1]!.length} players`;
  });
  await onlyOneLobby(match);
  const [first, second] = await Promise.all([lobbyNames(a.page), lobbyNames(b.page)]);
  if (first!.join('\n') !== second!.join('\n'))
    throw new Fault('expected the same two players; the two lobbies differ');
  /* The QA accounts share one name, so the seat that each player calls his own tells them apart. */
  const own = await Promise.all(both(match).map(ownSeat));
  if (own[0] === own[1]) throw new Fault('expected two seats; both players have the same one');
  /* A guest starts with Blocks. Both play Blobs here, where an attack takes a few pieces instead of many rows. */
  const change = (await gameFrame(b.page)).getByRole('button', { name: 'Plays Blocks. Change to Blobs', exact: true });
  if (await change.isVisible()) await change.click();
  return 'one lobby each, the same two players';
}

async function ownSeat({ page }: Player): Promise<string | null> {
  return (await gameFrame(page)).locator('.lobby-seat--local').getAttribute('data-seat');
}

async function lobbyNames(page: Page): Promise<string[]> {
  const frame = await openFrame(page);
  return frame ? frame.locator('.lobby-seat .lobby-seat__name').allInnerTexts() : [];
}

/** The falling piece's column, or undefined between two pieces. */
function column({ board }: View): number | undefined {
  const { pair, piece } = (board?.engine ?? {}) as { pair?: { pivot: { column: number } }; piece?: { x: number } };
  return pair?.pivot.column ?? piece?.x;
}

async function boardTakesInput(match: Match, player: Player): Promise<void> {
  await until(match, `${player.name}'s piece to move with a button`, 25_000, async () => {
    const before = await view(player);
    const from = column(before);
    if (from === undefined || before.screen !== null) return 'no piece to move';
    await press(player, from > 1 ? 'left' : 'right');
    await player.page.waitForTimeout(250);
    const now = column(await view(player));
    return now !== undefined && now !== from ? undefined : 'the piece stayed in its column';
  });
  const cells = (await view(player)).board?.cells;
  await until(match, `${player.name}'s board to change`, 25_000, async () => {
    await press(player, 'softDrop', 1_000);
    return (await view(player)).board?.cells === cells ? 'the same board' : undefined;
  });
}

/** The two fighters as they are drawn on this page. */
async function fighters(page: Page) {
  const frame: import('playwright').Frame = await gameFrame(page);
  return frame.locator('.ah-fighter').evaluateAll((drawn) =>
    drawn.map((element) => {
      const { width, height } = element.getBoundingClientRect();
      return { idle: (element as HTMLElement).dataset.pose === 'idle', width, height };
    }),
  );
}

/* Width, height and body height of each fighter's idle picture, as Blobs measures them (tiny-roster.ts). What sticks up
 * above a head, such as a plume or a spear, is not body. No two pictures have one shape, so the shape names the fighter. */
const PICTURES = [
  [84, 89, 66],
  [72, 89, 67],
  [70, 150, 74],
  [58, 69, 65],
  [58, 74, 64],
  [98, 69, 62],
] as const;

/** How tall a fighter's body stands on screen, or undefined for a picture that Blobs did not have when this was made. */
export function bodyHeight({ width, height }: { width: number; height: number }): number | undefined {
  const picture = PICTURES.find(([w, h]) => Math.abs(width / height - w / h) < 0.01);
  return picture && (height * picture[2]) / picture[1];
}

async function sameHeight(match: Match, { name, page }: Player): Promise<string> {
  let heights: number[] = [];
  await until(match, `two idle fighters on ${name}'s screen`, 20_000, async () => {
    const pair = await fighters(page);
    if (pair.length !== 2 || pair.some(({ idle, height }) => !idle || !height)) return `${pair.length} fighters`;
    heights = pair.map((fighter) => {
      const body = bodyHeight(fighter);
      if (body === undefined) throw new Blocked('a fighter this check has no measurements for');
      return body;
    });
    return undefined;
  });
  const [one, two] = heights as [number, number];
  const words = `${one.toFixed(1)} and ${two.toFixed(1)} px`;
  if (Math.abs(one - two) > 1)
    throw new Fault(`expected fighters of one height on ${name}'s screen; they are ${words}`);
  return words;
}

export async function startMatch(match: Match): Promise<string> {
  await start([match.a.page, match.b.page]);
  match.playing = true;
  await roundOn(match, 'the match on both screens', 45_000);
  await Promise.all(both(match).map((player) => boardTakesInput(match, player)));
  const heights = await Promise.all(both(match).map((player) => sameHeight(match, player)));
  return `both boards take input; fighters ${heights.join(', ')}`;
}

/** One player attacks while the other avoids chains, which would cancel it, until both pages agree what became of it. */
async function attack(match: Match, from: Player, to: Player): Promise<string> {
  const look = async (): Promise<Look> => {
    const [own, other, fromGot, toGot] = await Promise.all([view(from), view(to), received(from), received(to)]);
    return { from: own, to: other, fromGot, toGot };
  };
  const follow = followAttack({ from: from.name, to: to.name }, await look());
  [from.aim, to.aim] = ['attack', 'take'];
  let became = '';
  try {
    const took = await until(match, `an attack from ${from.name} on ${to.name}'s board`, 75_000, async () => {
      const fate = follow(await look());
      became = fate.done === 'cancelled' ? `, cancelled by ${to.name}'s clear` : '';
      return fate.done ? undefined : fate.seen;
    });
    return `${from.name} to ${to.name} in ${took} s${became}`;
  } finally {
    from.aim = to.aim = 'rest';
  }
}

export async function attacksBothWays(match: Match): Promise<string> {
  const { a, b } = match;
  return `${await attack(match, a, b)}, ${await attack(match, b, a)}`;
}

export async function dropAndReturn(match: Match): Promise<string> {
  const { a, b } = match;
  await roundOn(match, 'a running round before the connection drops', 30_000);
  const before = await view(b);
  match.link.cut();
  let told = false;
  try {
    for (const end = Date.now() + DROP_MS; Date.now() < end; await a.page.waitForTimeout(250))
      told ||= (await view(a)).connection !== '';
  } finally {
    match.link.restore();
  }
  const back = await until(match, 'B back in the same match', 45_000, async () => {
    const said = await refusal(b.page);
    if (said) throw new Fault(`expected B back in the match; the app said "${said}"`);
    const [one, two] = await views(match);
    if (roomOf(b.page) !== match.room || roomOf(a.page) !== match.room) return 'the players in different rooms';
    if (one.screen === 'lobby' || two.screen === 'lobby') return 'a lobby';
    if (one.screen !== null || two.screen !== null || one.connection || two.connection || !one.board || !two.board)
      return `${describe(a, one)}; ${describe(b, two)}`;
    if (one.epoch !== two.epoch) return 'two different matches';
    return two.epoch === before.epoch ? undefined : 'a new match';
  });
  const agreed = await agree(match);
  const ways = await attacksBothWays(match);
  return `back in ${back} s; ${told ? 'A was told' : 'A was not told'}; ${agreed}; ${ways}`;
}

/** Both games work out a sum of the whole match for the same ticks and send it to each other. */
async function agree(match: Match): Promise<string> {
  const { a, b } = match;
  const since = Math.max(
    ...(await views(match)).flatMap(({ sums }) => Object.keys(sums).map((k) => Number(k.split(':').at(-1)))),
    0,
  );
  let result = { compared: 0, same: 0 };
  const took = await until(match, 'both games to agree on the state', 30_000, async () => {
    result = agreement(await view(a), await view(b), since);
    return result.same > 0 ? undefined : `${result.compared} sums compared, none equal`;
  });
  return `the state agrees after ${took} s`;
}

/** The end screen in full: the winner and each side's rounds. */
const outcome = ({ reason, sides }: View) => [reason, ...sides].join(', ');

export async function finishAndRematch(match: Match): Promise<string> {
  const { a, b } = match;
  [a.aim, b.aim] = ['survive', 'lose'];
  await until(match, 'the end screen for both', 120_000, async () => {
    const seen = await views(match);
    return seen.every(({ heading }) => heading === 'Match over')
      ? undefined
      : both(match)
          .map((player, i) => describe(player, seen[i]!))
          .join('; ');
  });
  a.aim = b.aim = 'rest';
  const [one, two] = await views(match);
  if (outcome(one) !== outcome(two))
    throw new Fault(`expected one result; A shows "${outcome(one)}" and B shows "${outcome(two)}"`);
  if (!/ wins the match$/u.test(one.reason)) throw new Fault(`expected a winner; both show "${one.reason}"`);
  await rematch([a.page, b.page]);
  await start([a.page, b.page]);
  await roundOn(match, 'the rematch on both screens', 45_000);
  const again = await views(match);
  if (again.some(({ epoch }) => epoch === one.epoch)) throw new Fault('expected a new match; it is still the old one');
  return `"${one.reason}" on both; the rematch runs for both`;
}

export async function leaveAndReturn(match: Match): Promise<string> {
  const { b } = match;
  /* The hands lift every pause, and this step opens the menu on purpose. */
  match.playing = false;
  await b.page.getByRole('button', { name: 'Menu', exact: true }).click();
  await b.page
    .getByRole('button', { name: 'Leave game', exact: true })
    .or(b.page.getByRole('link', { name: 'Leave game', exact: true }))
    .click();
  await b.page.waitForURL((url) => !url.searchParams.has('room'));
  await b.page.goto(match.invite, { waitUntil: 'domcontentloaded' });
  let where = '';
  await until(match, 'B back in the room', 60_000, async () => {
    const said = await refusal(b.page);
    if (said) throw new Fault(`expected B back in the room; the app said "${said}"`);
    if (roomOf(b.page) !== match.room) return 'B outside the room';
    const { screen, board } = await view(b);
    where = screen === 'lobby' ? 'the lobby' : screen === null && board ? 'the match' : '';
    return where ? undefined : describe(b, await view(b));
  });
  return `B is back in ${where}`;
}

/** Keep both players' hands moving for the whole run; each does what the step in progress asks. */
export function play(match: Match, over: () => boolean): Promise<unknown> {
  return Promise.allSettled(both(match).map((player) => hands(player, () => over() || !match.playing)));
}
