import type { MultiplayerManifest } from '../../manifest.js';
import type { GameLink, OneLeadsGame } from '../../play.js';
import type { Seat } from '../../seats.js';
import { randomFrom } from '../network.js';

/** Made up for the test kit. Boats steer to a buoy, and the leader decides who got it. */
export const paperBoatsManifest: MultiplayerManifest = {
  version: 1,
  seats: { min: 2, max: 4 },
  play: {
    way: 'one-leads',
    stepsPerSecond: 60,
    snapshotsPerSecond: 20,
    whenLeaderLeaves: 'hand-over',
    leaderAwaySeconds: 5,
    whenPlayerAway: 'play-on',
  },
  lateJoin: 'play',
  holdSeatSeconds: 20,
  channels: { buoy: { delivery: 'reliable-ordered', maxBytes: 16, perSecond: 20 } },
};

const POND = 100;
const SPEED = 0.4;
const TURN = 0.08;

interface Boat {
  x: number;
  y: number;
  angle: number;
  buoys: number;
}

interface Pond {
  random: number;
  buoy: { x: number; y: number };
  boats: Record<Seat, Boat>;
}

export interface PaperBoats extends OneLeadsGame {
  /** What the leader said, as it is on this device's screen. On the leader's device it is the match itself. */
  readonly pond: Pond;
  /** This player's boat, ahead of what the leader said. */
  readonly ownBoat: Boat | undefined;
  /** The buoys this device heard of. */
  readonly heard: number;
}

/** `bot` steers this player's boat, so that a run needs nobody at the keys. */
export function paperBoats(bot: number): PaperBoats {
  const choose = randomFrom(bot);
  let pond: Pond = { random: 1, buoy: { x: 50, y: 50 }, boats: {} };
  let link: GameLink | undefined;
  let ownBoat: Boat | undefined;
  let heard = 0;
  let turn = 0;
  const draw = () => {
    pond.random = (Math.imul(pond.random, 1_664_525) + 1_013_904_223) >>> 0;
    return (pond.random >>> 16) % POND;
  };
  return {
    get pond() {
      return pond;
    },
    get ownBoat() {
      return ownBoat;
    },
    get heard() {
      return heard;
    },
    begin({ seed }, given) {
      pond = { random: seed, buoy: { x: 50, y: 50 }, boats: {} };
      link = given;
      ownBoat = undefined;
      heard = 0;
    },
    input(step) {
      if (step % 20 === 0) turn = Math.floor(choose() * 3);
      return Uint8Array.of(turn);
    },
    lead(_step, inputs) {
      for (const seat of Object.keys(pond.boats).map(Number)) if (!inputs.has(seat)) delete pond.boats[seat];
      for (const [seat, turns] of inputs) {
        const boat = (pond.boats[seat] ??= { x: 20 * (seat + 1), y: 10, angle: 0, buoys: 0 });
        for (const each of turns) row(boat, each);
        if (Math.hypot(boat.x - pond.buoy.x, boat.y - pond.buoy.y) > 6) continue;
        boat.buoys += 1;
        pond.buoy = { x: draw(), y: draw() };
        heard += 1;
        link?.send('buoy', Uint8Array.of(seat));
      }
    },
    snapshot: () => new TextEncoder().encode(JSON.stringify(pond)),
    show({ older, newer, amount }) {
      const from = read(older);
      pond = read(newer);
      for (const [seat, boat] of Object.entries(pond.boats)) {
        const before = from.boats[Number(seat)];
        if (!before) continue;
        boat.x = between(before.x, boat.x, amount);
        boat.y = between(before.y, boat.y, amount);
      }
    },
    predict(latest, unseen) {
      const mine = link?.mySeat ?? null;
      ownBoat = mine === null ? undefined : read(latest).boats[mine];
      if (ownBoat) for (const each of unseen) row(ownBoat, each);
    },
    takeOver(latest) {
      if (latest) pond = read(latest);
      ownBoat = undefined;
    },
    message({ channel }) {
      if (channel === 'buoy') heard += 1;
    },
  };
}

function row(boat: Boat, input: Uint8Array): void {
  boat.angle += ((input[0] ?? 1) - 1) * TURN;
  boat.x = (boat.x + Math.cos(boat.angle) * SPEED + POND) % POND;
  boat.y = (boat.y + Math.sin(boat.angle) * SPEED + POND) % POND;
}

/** A boat that leaves the pond on one side comes in on the other, and must not slide across it. */
function between(from: number, to: number, amount: number): number {
  return Math.abs(to - from) > POND / 2 ? to : from + (to - from) * amount;
}

function read(snapshot: Uint8Array): Pond {
  return JSON.parse(new TextDecoder().decode(snapshot)) as Pond;
}
