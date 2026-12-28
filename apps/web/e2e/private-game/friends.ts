import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import type { Player } from './player';

export const probe = await readFile(new URL('./probe.lua', import.meta.url), 'utf8');

export type Ape = {
  x: number;
  y: number;
  bananas: number;
  human: boolean;
  dodging: boolean;
  flags: string;
  color: number;
  wins: number;
};
export type View = {
  phase: string;
  leads: boolean;
  run: number;
  term: number;
  place: number;
  screen: string;
  timer: number;
  map: string;
  copied: boolean;
  apes: Ape[];
  bananas: string;
  items: string;
  chests: string;
  trees: string;
  drops: string;
  lava: string;
  shots: number;
  ash: number;
  round: number;
  winners: string;
  /** The colours chosen, by seat, with an r for who is ready. */
  picks: string;
};

function read(online: string[], shown: string): View {
  const [
    phase = 'solo',
    leads,
    run,
    term,
    place,
    screen = shown,
    timer,
    map = '',
    copied,
    apes = '',
    bananas = '',
    items = '',
    chests = '',
    trees = '',
    drops = '',
    lava = '',
    counts = '',
    winners = '',
    picks = '',
  ] = online;
  const [shots = 0, ash = 0, round = 0] = counts.split(' ').map(Number);
  return {
    ...{
      phase,
      leads: leads === 'true',
      run: Number(run),
      term: Number(term),
      place: Number(place),
      screen,
      timer: Number(timer),
    },
    ...{
      map,
      copied: copied === 'true',
      bananas,
      items,
      chests,
      trees,
      drops,
      lava,
      shots,
      ash,
      round,
      winners,
      picks,
    },
    apes: (apes ? apes.split(';') : []).map((ape) => {
      const [x, y, has, flags = '', color, wins] = ape.split(' ');
      return {
        ...{ x: Number(x), y: Number(y), bananas: Number(has), flags, human: flags.startsWith('h') },
        ...{ dodging: flags.includes('d'), color: Number(color), wins: Number(wins) },
      };
    }),
  };
}

/** What one device shows of the match. The numbers of the apes are the same on all devices. */
export async function view(player: Player): Promise<View> {
  const { online, screen } = await player.seen();
  return read(online, screen);
}

/** Every picture of the last seconds on each device. */
export async function record(players: Player[], during: () => Promise<unknown>) {
  const trace = (player: Player) => player.game().evaluate(() => window.trace());
  await Promise.all(players.map(trace));
  await during();
  const traces = await Promise.all(players.map(trace));
  return traces.map((pictures) =>
    pictures.map((picture) => read(picture.split('|'), '')).filter(({ screen }) => screen === 'playing'),
  );
}

/**
 * How alike the pictures of a guest are to those of the leader. The guest shows everything a little later, and his own ape
 * earlier, so each of his pictures is compared with those of the leader at most `seconds` before or after.
 */
export function alike(leader: View[], guest: View[], seconds: number) {
  const things = ['bananas', 'items', 'chests', 'trees', 'drops', 'lava'] as const;
  const right = Object.fromEntries([...things, 'scores'].map((key) => [key, 0])) as Record<
    (typeof things)[number] | 'scores',
    number
  >;
  const apart: number[] = [];
  const scores = ({ apes }: View) =>
    apes.map(({ bananas, human, color, wins }, i) => [i, bananas, human, color, wins].join());
  // The last pictures have no later ones to look for.
  const last = Math.min(...leader.map(({ timer }) => timer)) + seconds;
  const pictures = guest.filter(({ timer }) => timer > last);
  // A slow machine draws few pictures and several things change between two of them. So each thing counts by itself: the
  // leader showed all that the guest shows, and the guest shows all that the leader showed the whole time.
  const agrees = (shown: string[], near: string[][]) =>
    near.length > 0 &&
    shown.every((one) => near.some((other) => other.includes(one))) &&
    near[0]!.every((one) => shown.includes(one) || !near.every((other) => other.includes(one)));
  for (const picture of pictures) {
    const near = leader.filter(
      ({ timer, round }) => round === picture.round && Math.abs(timer - picture.timer) <= seconds,
    );
    const list = (text: string) => (text ? text.split(' ') : []);
    for (const key of things)
      if (
        agrees(
          list(picture[key]),
          near.map((one) => list(one[key])),
        )
      )
        right[key]++;
    if (agrees(scores(picture), near.map(scores))) right.scores++;
    for (const [i, ape] of picture.apes.entries())
      apart.push(Math.min(...near.map(({ apes }) => Math.hypot(apes[i]!.x - ape.x, apes[i]!.y - ape.y))));
  }
  apart.sort((a, b) => a - b);
  const share = Object.fromEntries(Object.entries(right).map(([key, count]) => [key, count / pictures.length]));
  return {
    pictures: pictures.length,
    share,
    median: apart[apart.length >> 1]!,
    most: apart[Math.floor(apart.length * 0.99)]!,
  };
}

export async function until(player: Player, reached: (view: View) => boolean, what: string, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; ; await delay(50)) {
    const seen = await view(player);
    if (reached(seen)) return seen;
    if (Date.now() > end)
      throw new Error(
        `no ${what} after ${seconds} s: ${JSON.stringify(seen)}, heard ${(await player.seen()).heard.slice(-8).join(' ')}`,
      );
  }
}

/** All devices show the same at one moment, which a slow line reaches only when little happens. */
export async function agree(players: Player[], same: (views: View[]) => string | undefined, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; ; await delay(40)) {
    const views = await Promise.all(players.map(view));
    const difference = same(views);
    if (!difference) return views;
    if (Date.now() > end) throw new Error(`the devices differ after ${seconds} s: ${difference}`);
  }
}

/** The first difference between what two devices show, or nothing. Apes may stand `tolerance` pixels apart. */
export function differs(views: View[], tolerance: number): string | undefined {
  const [first, ...others] = views as [View, ...View[]];
  for (const other of others) {
    for (const key of [
      'screen',
      'map',
      'round',
      'run',
      'winners',
      'bananas',
      'items',
      'chests',
      'trees',
      'drops',
      'lava',
    ] as const)
      if (first[key] !== other[key]) return `${key}: ${first[key]} | ${other[key]}`;
    if (Math.abs(first.timer - other.timer) > 0.6) return `timer: ${first.timer} | ${other.timer}`;
    for (const [i, ape] of first.apes.entries()) {
      const seen = other.apes[i]!;
      for (const key of ['bananas', 'human', 'color', 'wins'] as const)
        if (ape[key] !== seen[key]) return `ape ${i + 1} ${key}: ${ape[key]} | ${seen[key]}`;
      const apart = Math.hypot(ape.x - seen.x, ape.y - seen.y);
      if (apart > tolerance) return `ape ${i + 1} stands ${Math.round(apart)} apart`;
    }
  }
  return undefined;
}
