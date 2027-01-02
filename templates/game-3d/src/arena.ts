import type { HostApi, Vec3 } from '@ogm/contracts';
import { testRun } from '@gm/sdk/core';
import { slide, type Solids } from '@gm/sdk/motion';

import type { LevelDesign, PlayerState } from './game.js';

/*
 * The editor's test arena: enemies the creator places and fights, in the level as it is. The SDK keeps the player's own
 * run and brings it back when the arena closes, so nothing here is saved. Add an enemy here, in `setUp` and `step`, and
 * as an item of the category `arena` in manifest.ts.
 */
export const WALKER_SIZE = 0.8;
/** How far a landing player may sink into a walker and still land on top. */
const STOMP_DEPTH = 0.3;
/** How near the middle of a player and a walker are when they touch. */
const REACH = 0.8;
/** Seconds before a touch counts, so a walker placed on the start does not win at once. */
const HEAD_START = 1;

/** Walks to and fro between the walls. Jump on it to beat it; its touch loses the fight. */
export interface Walker {
  id: string;
  /** The middle of its feet. */
  position: Vec3;
  direction: 1 | -1;
  speed: number;
}

/** What the arena needs of the game around it. */
export interface ArenaLevel {
  /** The player who fights, or nothing while nobody plays. */
  player(): PlayerState | undefined;
  /** Puts the player back at the start. */
  restart(): void;
  globals(): LevelDesign['globals'];
  solids(): Solids;
}

/** The creator's number for this one, or the usual one. An older layout may hold anything. */
const speedOf = (data: unknown) => {
  const speed = (data as { speed?: unknown } | undefined)?.speed;
  return typeof speed === 'number' && speed >= 0.5 && speed <= 6 ? speed : 2;
};

export function createArena(host: Pick<HostApi, 'events'>, level: ArenaLevel) {
  let walkers: Walker[] = [];
  let isStill = false;
  let fought = 0;

  const run = testRun(host, {
    /** Everything where the creator put it, and the player at the start. */
    setUp(layout) {
      level.restart();
      const start = level.player()?.position[0] ?? 0;
      walkers = layout.map(({ id, position: [x, , z], data }) => ({
        ...{ id, position: [x, 0, z], speed: speedOf(data) },
        direction: start < x ? -1 : 1,
      }));
    },
    start: () => void (fought = 0),
    clear: () => void (walkers = []),
  });
  const walk = (walker: Walker, dt: number) => {
    const [x, , z] = walker.position;
    const way = walker.direction * walker.speed * dt;
    const to = slide({ x, y: z, radius: WALKER_SIZE / 2 }, { x: way, y: 0 }, level.solids());
    if (Math.abs(to.x - x) < Math.abs(way) / 2) walker.direction = walker.direction === 1 ? -1 : 1;
    walker.position = [to.x, 0, to.y];
  };

  return {
    walkers: (): readonly Walker[] => walkers,
    /** What the editor calls on the game. */
    hooks: {
      editorArena: run.editorArena,
      /** "Enemies still": they neither move nor hurt, and can be beaten. */
      setTest: (values: Readonly<Record<string, unknown>>) => void (isStill = values['test.still'] === true),
    },
    step(dt: number) {
      if (!run.running) return;
      fought += dt;
      if (!isStill) for (const walker of walkers) walk(walker, dt);
      const player = level.player();
      if (!player) return;
      const [x, y, z] = player.position;
      const feet = y - 1;
      const touched = walkers.find(
        ({ position }) => Math.hypot(position[0] - x, position[2] - z) < REACH && feet < WALKER_SIZE,
      );
      if (!touched) return;
      if (player.velocity[1] < 0 && feet >= WALKER_SIZE - STOMP_DEPTH) {
        walkers = walkers.filter((walker) => walker !== touched);
        player.velocity = [player.velocity[0], level.globals()['player.jump'] / 2, player.velocity[2]];
        if (!walkers.length) run.end('complete');
      } else if (!isStill && fought > HEAD_START) {
        run.end('fail');
        run.again();
      }
    },
  };
}
export type Arena = ReturnType<typeof createArena>;
