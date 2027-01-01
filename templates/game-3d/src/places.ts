import { isFree } from '@gm/sdk/motion';
import type { GameInstance, HostApi, SceneDoc } from '@ogm/contracts';

import { PLAYER_GROUND_Y, PLAYER_RADIUS, type GameSave, type LevelDesign, type PlayerState } from './game.js';
import { DEFAULT_PLAN, findings, planOf, solidBoxes, type Plan } from './plan.js';
import { putPlayer } from './play-from.js';

/** A player on a start of the place, or in a drawing that has none yet on its first cell. */
export function spawnPlayer({ starts, cells }: Plan, playerIndex: number, playerId: string): PlayerState {
  const { x, y } = starts[playerIndex % Math.max(1, starts.length)] ?? cells[0] ?? { x: 0, y: 0 };
  return { id: playerId, playerIndex, position: [x, PLAYER_GROUND_Y, y], velocity: [0, 0, 0] };
}

/** Why a place can't be played, as the editor asks for it. */
const refusal = (plan: Plan) => {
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

  /** The players on the starts of a drawing. Nothing of the last place goes along. */
  const startIn = (doc: SceneDoc, run: GameSave) => {
    const next = planOf(doc);
    known.set(doc.scene, next);
    show(next);
    run.place = doc.scene;
    toStarts(run, () => false);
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
    /** What the editor asks a game about a drawing: check it, play it, try it from a point. */
    hooks: (
      run: () => GameSave,
    ): Pick<GameInstance<LevelDesign, GameSave>, 'checkScene' | 'loadScene' | 'tryScene'> => ({
      checkScene: (doc) => findings(planOf(doc)),
      loadScene({ doc }) {
        startIn(doc, run());
        return refusal(plan);
      },
      tryScene({ doc }, _fields, from) {
        const refused = refusal(planOf(doc));
        if (refused) return refused;
        startIn(doc, run());
        if (from) putPlayer(run().players.player_0, plan, [from.x - plan.middle.x, 0, from.y - plan.middle.y]);
        return undefined;
      },
    }),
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
