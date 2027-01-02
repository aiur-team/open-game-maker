import type { GameInstance, SceneGround } from '@ogm/contracts';

import type { GameSave, LevelDesign } from './game.js';
import { refusal, type Places } from './places.js';
import { DEFAULT_ROOM, findings, planOf } from './plan.js';
import { putPlayer } from './play-from.js';

type Hooks = 'checkScene' | 'loadScene' | 'tryScene' | 'sceneHere' | 'liveEdit' | 'playFrom';

/** What the editor asks a game about a place: check it, play it, start at a point of it, change it in the game. */
export const placeHooks = (places: Places, run: () => GameSave): Pick<GameInstance<LevelDesign, GameSave>, Hooks> => ({
  checkScene: (doc) => findings(planOf(doc)),
  loadScene(head) {
    places.startIn(head, run());
    return refusal(places.plan());
  },
  tryScene(head, _fields, from) {
    const plan = planOf(head.doc);
    const refused = refusal(plan);
    if (refused) return refused;
    places.startIn(head, run());
    if (from) putPlayer(run().players.player_0, plan, [from.x - plan.middle.x, 0, from.y - plan.middle.y]);
    return undefined;
  },
  playFrom: (position) => putPlayer(run().players.player_0, places.plan(), position),
  sceneHere() {
    const { key, doc, from, plan } = places.now();
    /* A drawing that was only opened from the map is changed there. */
    if (!from && key !== DEFAULT_ROOM.scene) return { refused: 'Change this place on the map' };
    places.open();
    const origin: SceneGround['origin'] = [-plan.middle.x, 0, -plan.middle.y];
    return { key, doc, from, ground: { origin, x: [1, 0, 0], y: [0, 0, 1] } };
  },
  liveEdit: {
    setMode: (mode) => void (mode === 'play' && places.close()),
    applyScene(doc, here = places.now().key) {
      if (here !== places.now().key) throw new Error('The player stands somewhere else');
      places.change(doc, run());
    },
  },
});
