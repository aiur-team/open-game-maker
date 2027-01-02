import { readScenePool, sceneFinder, type PooledScene } from '@gm/sdk/core';
import { isFree } from '@gm/sdk/motion';
import type { HostApi, SceneDoc, SceneHead, SceneRef } from '@ogm/contracts';

import { PLAYER_GROUND_Y, PLAYER_RADIUS, type GameSave, type PlayerState } from './game.js';
import { DEFAULT_PLAN, DEFAULT_ROOM, findings, planOf, solidBoxes, type Plan } from './plan.js';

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

  let find: (scene: string) => void = () => undefined;
  const asPlace = ({ from, doc }: PooledScene): Place => ({ key: doc.scene, doc, plan: planOf(doc), from });
  const learn = (one: Place) => !refusal(one.plan) && known.set(one.key, one);

  const isFreeHere = ({ position: [x, , y] }: PlayerState) => isFree({ x, y, radius: PLAYER_RADIUS }, { boxes });

  return {
    plan: () => place.plan,
    boxes: () => boxes,
    /** Tells the place now, and every other one from then on. */
    onPlace(listener: PlaceListener): () => void {
      listeners.add(listener);
      tell(listener);
      return () => void listeners.delete(listener);
    },
    now: () => place,
    /** The creator begins to change the place, and is done with it. */
    open: () => show(place, true),
    close: () => show(place),
    /** A player who starts again, as for a fight in the arena. Nobody changes the place then. */
    restart(playerId: string): PlayerState {
      show(place);
      return spawnPlayer(place.plan, 0, playerId);
    },
    /** The players on the starts of a drawing. Nothing of the last place goes along. */
    startIn({ doc, rev }: SceneHead, run: GameSave) {
      const from = known.get(doc.scene)?.from;
      const next = { key: doc.scene, doc, plan: planOf(doc), ...(from?.rev === rev && { from }) };
      known.set(doc.scene, next);
      show(next);
      run.place = doc.scene;
      toStarts(run, () => false);
    },
    /** The place as it is drawn now. Only who would stand in a new wall is moved. */
    change(doc: SceneDoc, run: GameSave) {
      const next = { ...place, doc, plan: planOf(doc) };
      for (const [id, one] of known) if (one.key === place.key) known.set(id, next);
      /* Once the editor has saved it as a scene, this run goes on there when the game is opened again. */
      if (doc.scene !== DEFAULT_ROOM.scene) {
        known.set(doc.scene, next);
        run.place = doc.scene;
      }
      show(next, isOpen);
      toStarts(run, isFreeHere);
    },
    /** Goes on where a saved run was. In a place that is gone, or where a wall stands now, a player starts again. */
    goOn(saved: GameSave, now: string | undefined): GameSave {
      const there = known.get(saved.place);
      if (there) show(there);
      else if (now === undefined) delete saved.place;
      else saved.place = now;
      toStarts(saved, (player) => !!there && isFreeHere(player));
      return saved;
    },
    /** As the host of the room says. Everybody stays where it has them, also while its place can't be had here. */
    follow(snapshot: GameSave): GameSave {
      const there = known.get(snapshot.place);
      if (there) show(there);
      else find(snapshot.place!);
      return snapshot;
    },
    /** Reads every place the creator put into the game, and goes to one of them. Answers with its id. */
    async read(host: HostApi): Promise<string | undefined> {
      find = sceneFinder(host, (one) => learn(asPlace(one)));
      const playable = (await readScenePool(host)).map(asPlace).filter(learn);
      const first = playable[playable.length > 1 ? host.rng.int(playable.length) : 0];
      if (first) show(first);
      return first?.key;
    },
  };
}
export type Places = ReturnType<typeof createPlaces>;
