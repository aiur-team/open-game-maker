import { isFree } from '@gm/sdk/motion';
import type { GameInstance, HostApi, SceneDoc, SceneGround, SceneHead, SceneRef } from '@ogm/contracts';

import { PLAYER_GROUND_Y, PLAYER_RADIUS, type GameSave, type LevelDesign, type PlayerState } from './game.js';
import { DEFAULT_PLAN, DEFAULT_ROOM, findings, planOf, solidBoxes, type Plan } from './plan.js';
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

/** A place as it is now: the creator may be changing it while the game stands still. */
interface Place {
  /** Stays the same until the page is closed, whatever scene it is saved as. */
  key: string;
  doc: SceneDoc;
  plan: Plan;
  /** The saved scene it was read from. */
  from?: SceneRef;
}

/** Hears the place now. With `drawing`, the creator is changing it, and this is what it is made of. */
export type PlaceListener = (plan: Plan, drawing?: SceneDoc) => void;

/** The drawn places this game knows, and the one it is played in now. */
export function createPlaces() {
  let place: Place = { key: DEFAULT_ROOM.scene, doc: DEFAULT_ROOM, plan: DEFAULT_PLAN };
  const known = new Map<string | undefined, Place>([[undefined, place]]);
  const listeners = new Set<PlaceListener>();
  let boxes = solidBoxes(place.plan);
  let isOpen = false;

  const tell = (listener: PlaceListener) => listener(place.plan, isOpen ? place.doc : undefined);
  const show = (next: Place, open = false) => {
    if (next === place && open === isOpen) return;
    place = next;
    isOpen = open;
    boxes = solidBoxes(place.plan);
    listeners.forEach(tell);
  };
  const toStarts = ({ players }: GameSave, stays: (player: PlayerState) => boolean) => {
    for (const player of Object.values(players))
      if (!stays(player)) players[player.id] = spawnPlayer(place.plan, player.playerIndex, player.id);
  };

  const isFreeHere = ({ position: [x, , y] }: PlayerState) => isFree({ x, y, radius: PLAYER_RADIUS }, { boxes });

  /** The players on the starts of a drawing. Nothing of the last place goes along. */
  const startIn = ({ doc, rev }: SceneHead, run: GameSave) => {
    const from = known.get(doc.scene)?.from;
    const next = { key: doc.scene, doc, plan: planOf(doc), ...(from?.rev === rev && { from }) };
    known.set(doc.scene, next);
    show(next);
    run.place = doc.scene;
    toStarts(run, () => false);
  };

  return {
    plan: () => place.plan,
    boxes: () => boxes,
    /** Tells the place now, and every other one from then on. */
    onPlace(listener: PlaceListener): () => void {
      listeners.add(listener);
      tell(listener);
      return () => void listeners.delete(listener);
    },
    /** The creator is done changing the place. */
    close: () => show(place),
    /** What the editor asks a game about a drawing: check it, play it, try it from a point, change it in the game. */
    hooks: (
      run: () => GameSave,
    ): Pick<
      GameInstance<LevelDesign, GameSave>,
      'checkScene' | 'loadScene' | 'tryScene' | 'sceneHere' | 'liveEdit'
    > => ({
      checkScene: (doc) => findings(planOf(doc)),
      loadScene(head) {
        startIn(head, run());
        return refusal(place.plan);
      },
      tryScene(head, _fields, from) {
        const refused = refusal(planOf(head.doc));
        if (refused) return refused;
        startIn(head, run());
        const { plan } = place;
        if (from) putPlayer(run().players.player_0, plan, [from.x - plan.middle.x, 0, from.y - plan.middle.y]);
        return undefined;
      },
      sceneHere() {
        const { key, doc, from, plan } = place;
        /* A drawing that was only opened from the map is changed there. */
        if (!from && key !== DEFAULT_ROOM.scene) return { refused: 'Change this place on the map' };
        show(place, true);
        const ground = {
          origin: [-plan.middle.x, 0, -plan.middle.y],
          x: [1, 0, 0],
          y: [0, 0, 1],
        } satisfies SceneGround;
        return { key, doc, from, ground };
      },
      liveEdit: {
        setMode(mode) {
          if (mode === 'play') show(place);
        },
        applyScene(doc, here = place.key) {
          if (here !== place.key) throw new Error('The player stands somewhere else');
          const next = { ...place, doc, plan: planOf(doc) };
          for (const [id, one] of known) if (one.key === place.key) known.set(id, next);
          /* Once the editor has saved it as a scene, this run goes on there when the game is opened again. */
          if (doc.scene !== DEFAULT_ROOM.scene) {
            known.set(doc.scene, next);
            run().place = doc.scene;
          }
          show(next, isOpen);
          toStarts(run(), isFreeHere);
        },
      },
    }),
    /** Goes on where a saved run was. In a place that is gone, or where a wall stands now, a player starts again. */
    goOn(saved: GameSave, now: string | undefined): GameSave {
      const there = known.get(saved.place);
      if (there) show(there);
      else if (now === undefined) delete saved.place;
      else saved.place = now;
      toStarts(saved, (player) => !!there && isFreeHere(player));
      return saved;
    },
    /** Reads every place the creator put into the game, and goes to one of them. Answers with its id. */
    async read({ scenes, rng }: HostApi): Promise<string | undefined> {
      const pool = (await scenes?.list().catch(() => undefined)) ?? [];
      const read = async ({ scene, rev, hash }: SceneRef): Promise<Place> => {
        const { doc } = await scenes!.read({ scene, rev, hash });
        return { key: doc.scene, doc, plan: planOf(doc), from: { scene, rev, hash } };
      };
      const places = await Promise.all(pool.map((entry) => read(entry).catch(() => undefined)));
      const playable = places.filter((one) => one !== undefined).filter((one) => !refusal(one.plan));
      for (const one of playable) known.set(one.key, one);
      const first = playable[playable.length > 1 ? rng.int(playable.length) : 0];
      if (first) show(first);
      return first?.key;
    },
  };
}
