import { isFree } from '@gm/sdk/motion';
import type { HostApi, SceneDoc } from '@ogm/contracts';

import { PLAYER_GROUND_Y, PLAYER_RADIUS, type GameSave, type PlayerState } from './game.js';
import { DEFAULT_PLAN, findings, planOf, solidBoxes, type Plan } from './plan.js';

/** A player on a start of the place, or in a drawing that has none yet on its first cell. */
export function spawnPlayer({ starts, cells }: Plan, playerIndex: number, playerId: string): PlayerState {
  const { x, y } = starts[playerIndex % Math.max(1, starts.length)] ?? cells[0] ?? { x: 0, y: 0 };
  return { id: playerId, playerIndex, position: [x, PLAYER_GROUND_Y, y], velocity: [0, 0, 0] };
}

/** Why a place can't be played, as the editor asks for it. */
export const refusal = (plan: Plan) => {
  const { refused } = findings(plan);
  return refused === undefined ? undefined : { refused };
};

/** The drawn places this game knows, and the one it is played in now. */
export function createPlaces() {
  const known = new Map<string | undefined, Plan>([[undefined, DEFAULT_PLAN]]);
  const listeners = new Set<(plan: Plan) => void>();
  let plan = DEFAULT_PLAN;
  let boxes = solidBoxes(plan);

  const show = (next: Plan) => {
    if (next === plan) return;
    plan = next;
    boxes = solidBoxes(plan);
    for (const listener of listeners) listener(plan);
  };
  const toStarts = ({ players }: GameSave, stays: (player: PlayerState) => boolean) => {
    for (const player of Object.values(players))
      if (!stays(player)) players[player.id] = spawnPlayer(plan, player.playerIndex, player.id);
  };

  return {
    plan: () => plan,
    boxes: () => boxes,
    /** Tells the place now, and every other one from then on. */
    onPlace(listener: (plan: Plan) => void): () => void {
      listeners.add(listener);
      listener(plan);
      return () => void listeners.delete(listener);
    },
    /** The players on the starts of a drawing. Nothing of the last place goes along. */
    startIn(doc: SceneDoc, run: GameSave): void {
      const next = planOf(doc);
      known.set(doc.scene, next);
      show(next);
      run.place = doc.scene;
      toStarts(run, () => false);
    },
    /** Goes on where a saved run was. In a place that is gone, or where a wall stands now, a player starts again. */
    goOn(saved: GameSave, now: string | undefined): GameSave {
      const there = known.get(saved.place);
      if (there) show(there);
      else if (now === undefined) delete saved.place;
      else saved.place = now;
      toStarts(saved, ({ position: [x, , y] }) => !!there && isFree({ x, y, radius: PLAYER_RADIUS }, { boxes }));
      return saved;
    },
    /** Reads every place the creator put into the game, and goes to one of them. Answers with its id. */
    async read({ scenes, rng }: HostApi): Promise<string | undefined> {
      const pool = (await scenes?.list().catch(() => undefined)) ?? [];
      const heads = await Promise.all(pool.map((entry) => scenes!.read(entry).catch(() => undefined)));
      const playable = heads
        .flatMap((head) => (head ? { id: head.doc.scene, plan: planOf(head.doc) } : []))
        .filter((one) => !refusal(one.plan));
      for (const one of playable) known.set(one.id, one.plan);
      const first = playable[playable.length > 1 ? rng.int(playable.length) : 0];
      if (first) show(first.plan);
      return first?.id;
    },
  };
}
