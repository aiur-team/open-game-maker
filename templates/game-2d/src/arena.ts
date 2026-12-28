import type { ArenaUpdate, HostApi, PlacementResult, Vec3 } from '@ogm/contracts';
import { createAnalytics } from '@gm/sdk/analytics';

import type { PlatformDesign } from './game.js';
import { addPlayer, GROUND_Y, PLAYER_HEIGHT, PLAYER_WIDTH, type SimulationState } from './state.js';

/*
 * The editor's test arena: enemies the creator places and fights, over the level as it is. The SDK keeps the player's own
 * run and brings it back when the arena closes, so nothing here is saved. Add an enemy here, in `setUp` and `step`, and
 * as an item of the category `arena` in manifest.ts.
 */
export const WALKER_SIZE = 28;
/** How far a landing player may sink into a walker in one step and still land on top. */
const STOMP_DEPTH = 16;
/** Seconds before a touch counts, so a walker placed on the start does not win at once. */
const HEAD_START = 1;

/** Walks along what it stands on and turns at the ends. Jump on it to beat it; its touch loses the fight. */
export interface Walker {
  id: string;
  /** The middle of its feet. */
  x: number;
  y: number;
  direction: 1 | -1;
  speed: number;
}

export interface Arena {
  readonly walkers: readonly Walker[];
  update(update: ArenaUpdate, state: SimulationState, design: PlatformDesign): void;
  step(state: SimulationState, design: PlatformDesign, dt: number): void;
  /** The editor's "Enemies still": they neither move nor hurt, and can be beaten. */
  keepStill(still: boolean): void;
  fits(x: number, y: number, design: PlatformDesign): PlacementResult;
  position(id: string): Vec3 | undefined;
  pick(x: number, y: number): string[];
}

/** What is under a point: how high it is and where it ends. */
function groundUnder(state: SimulationState, design: PlatformDesign, x: number, y: number) {
  const ground = { y: GROUND_Y, from: 0, to: design.globals['level.width'] };
  return state.platforms
    .filter((platform) => Math.abs(x - platform.x) <= platform.width / 2 && y <= platform.y + platform.height)
    .map((platform) => ({ y: platform.y, from: platform.x - platform.width / 2, to: platform.x + platform.width / 2 }))
    .reduce((nearest, next) => (next.y < nearest.y ? next : nearest), ground);
}

/** The creator's number for this one, or the usual one. An older layout may hold anything. */
const speedOf = (data: unknown) => {
  const speed = (data as { speed?: unknown } | undefined)?.speed;
  return typeof speed === 'number' && speed >= 20 && speed <= 200 ? speed : 60;
};

export function createArena(host: Pick<HostApi, 'events'>): Arena {
  const attempts = createAnalytics(host);
  let walkers: Walker[] = [];
  let layout: ArenaUpdate['layout'] = [];
  let isFighting = false;
  let isStill = false;
  let fought = 0;

  const end = (outcome: 'complete' | 'fail' | 'quit') => {
    if (isFighting) attempts.attemptEnd('arena', outcome);
    isFighting = false;
  };
  /** Everything where the creator put it, and the player at the start. */
  const setUp = (state: SimulationState, design: PlatformDesign) => {
    addPlayer(state, design, 0, state.players.get(0)?.id ?? 'local');
    const start = state.players.get(0)!.pos.x;
    walkers = layout.map(({ id, position: [x, y], data }) => ({
      ...{ id, x, y: groundUnder(state, design, x, y).y },
      direction: start < x ? -1 : 1,
      speed: speedOf(data),
    }));
  };
  const fight = (state: SimulationState, design: PlatformDesign) => {
    setUp(state, design);
    isFighting = walkers.length > 0;
    fought = 0;
    if (isFighting) attempts.attemptStart('arena');
  };
  const walk = (walker: Walker, state: SimulationState, design: PlatformDesign, dt: number) => {
    const { from, to } = groundUnder(state, design, walker.x, walker.y);
    const [left, right] = [from + WALKER_SIZE / 2, to - WALKER_SIZE / 2];
    walker.x += walker.direction * walker.speed * dt;
    if (walker.x <= left) [walker.x, walker.direction] = [left, 1];
    else if (walker.x >= right) [walker.x, walker.direction] = [right, -1];
  };

  return {
    get walkers() {
      return walkers;
    },
    update({ phase, layout: next }, state, design) {
      end('quit');
      layout = phase === 'close' ? [] : next;
      if (phase === 'play') fight(state, design);
      else if (phase === 'close') walkers = [];
      else setUp(state, design);
    },
    step(state, design, dt) {
      if (!isFighting) return;
      fought += dt;
      if (!isStill) for (const walker of walkers) walk(walker, state, design, dt);
      const player = state.players.get(0);
      if (!player) return;
      const feet = player.pos.y + PLAYER_HEIGHT;
      const reach = (PLAYER_WIDTH + WALKER_SIZE) / 2;
      const touched = walkers.find(
        ({ x, y }) => Math.abs(x - player.pos.x) < reach && feet > y - WALKER_SIZE && player.pos.y < y,
      );
      if (!touched) return;
      if (player.vel.y > 0 && feet <= touched.y - WALKER_SIZE + STOMP_DEPTH) {
        walkers = walkers.filter((walker) => walker !== touched);
        player.vel.y = -design.globals['player.jump'] / 2;
        if (!walkers.length) end('complete');
      } else if (!isStill && fought > HEAD_START) {
        end('fail');
        fight(state, design);
      }
    },
    keepStill: (still) => void (isStill = still),
    fits: (x, y, design) =>
      x >= WALKER_SIZE / 2 && x <= design.globals['level.width'] - WALKER_SIZE / 2 && y >= 0 && y <= GROUND_Y + 40
        ? { ok: true }
        : { ok: false, reason: 'outside level bounds' },
    position(id) {
      const walker = walkers.find((candidate) => candidate.id === id);
      return walker && [walker.x, walker.y - WALKER_SIZE / 2, 0];
    },
    pick: (x, y) =>
      walkers
        .filter((walker) => Math.abs(x - walker.x) <= WALKER_SIZE / 2 && y <= walker.y && y >= walker.y - WALKER_SIZE)
        .map(({ id }) => id),
  };
}
