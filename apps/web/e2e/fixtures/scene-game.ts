import { boot } from '@gm/sdk/core';
import { checkSpace } from '@gm/sdk/nav';
import type { GameManifest, SceneDoc, SceneEntry, SceneFields, SceneHead } from '@ogm/contracts';

import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/*
 * A dungeon with one room: the pool's newest scene that belongs on this floor, or with Try it the scene the creator
 * tries, whatever its floors say. Its check goes by the drawing and by the settings, as Goblin Cellar's does: a scene
 * needs a doorway, and only a Room may have more than two pieces.
 */
export type SceneGameState = {
  mode: 'play' | 'edit';
  /** The scene on the editor's canvas. */
  shown?: string;
  /** The room this floor was made with. */
  room?: string;
  pool: readonly SceneEntry[];
};

const FLOOR = 1;
const { module } = createCounterGame();
/** What the editor sees of the game is the spec's: its categories, controls, palette, shape and dimension. */
const declared = (await (await fetch('./manifest.json')).json()) as GameManifest;
const game: Omit<SceneGameState, 'mode'> = { pool: [] };

function check({ doc }: SceneHead, fields: SceneFields) {
  const pieces = Object.values(doc.objects);
  if (pieces.length === 0) return { refused: 'empty' };
  if (!pieces.some(({ asset }) => asset.endsWith('/doorway'))) return { refused: 'no doorway' };
  if (pieces.length > 2 && fields.type !== 'room') return { refused: 'too big for dressing' };
  return undefined;
}

/** What is wrong with the drawing and where: the scene's own check, and floor that a hero can't get to. */
function look(doc: SceneDoc, fields: SceneFields) {
  const at = (...kinds: string[]) =>
    Object.values(doc.objects).flatMap(({ asset, pose: { x, y } }) =>
      kinds.some((kind) => asset.endsWith(`/${kind}`)) ? [{ x, y }] : [],
    );
  const openings = at('doorway');
  const { refused } = check({ rev: 0, doc }, fields) ?? {};
  if (refused) return { refused, at: at('floor', 'wall', 'pillar', 'doorway'), openings };
  const { cutOff, loose } = checkSpace({ cells: at('floor', 'doorway'), openings });
  if (loose.length) return { refused: 'Door not connected', at: loose, openings };
  return cutOff.length ? { refused: 'Part of it is closed off', at: cutOff, openings } : { openings };
}

/** Its hearts stand where Goblin Cellar's do: in the top left corner, under whatever the host says is covered there. */
const hearts = Object.assign(document.createElement('div'), { id: 'hearts', textContent: '♥♥♥♥♥' });
hearts.setAttribute('data-gm-hud', '');
hearts.style.cssText = 'position:fixed;left:16px;top:14px;font:28px/1 sans-serif;color:crimson';

const runtime = await boot(
  {
    ...module,
    manifest: {
      ...module.manifest,
      capabilities: ['live-edit'],
      dimension: declared.dimension,
      presentation: declared.presentation,
      palette: declared.palette,
      editorCategories: declared.editorCategories,
    },
    controls: declared.controls ?? [],
    async mount(host, design, save) {
      const instance = await module.mount(host, design, save);
      host.viewport.onChange(({ safe }) => (hearts.style.top = `${Math.max(14, safe.top)}px`));
      game.pool = (await host.scenes?.list()) ?? [];
      const here = ({ fields }: SceneEntry) => {
        const [first, last] = (fields?.floors ?? [1, 9]) as [number, number];
        return first <= FLOOR && FLOOR <= last;
      };
      game.room = game.pool.filter(here).at(-1)?.scene;
      return Object.assign(instance, {
        /* Like a real game it needs a moment for each change. */
        liveEdit: { setMode: () => new Promise<void>((done) => setTimeout(done, 300)), applyScene() {} },
        /* Goblin Cellar's first category is the arena, and the editor opens it at once. */
        editorArena() {},
        loadScene(head: SceneHead, fields: SceneFields) {
          game.shown = head.doc.scene;
          return check(head, fields);
        },
        checkScene: look,
        /* One room beside the stairs: the newest of the pool. */
        rollPool() {
          const room = game.pool.at(-1)?.scene;
          const cells = [3, 4].flatMap((x) => [0, 1].map((y) => ({ x, y })));
          return {
            ...{ label: 'Floor 3', rows: ['S....', '#  ..', '  ..E'], gaps: ['No room for floors 7–9'] },
            scenes: room ? [{ id: room, cells }] : [],
          };
        },
        /* The same walk in every scene. */
        sceneTrail: () =>
          game.room
            ? {
                scene: game.room,
                points: [
                  [5, 8],
                  [6.2, 8.1],
                  [7, 7.4],
                  [8, 7.8],
                  [8.4, 9.5],
                ],
              }
            : undefined,
        tryScene(head: SceneHead, fields: SceneFields) {
          const verdict = check(head, fields);
          if (!verdict) game.room = head.doc.scene;
          return verdict;
        },
      });
    },
  },
  { hostOrigin: new URL(document.referrer).origin, build: 'test' },
);
document.body.style.background = 'dimgray';
document.body.append(hearts);
Object.assign(window, { __sceneGame: (): SceneGameState => ({ ...game, mode: runtime.mode }) });
/* As in solo-sdk-game.ts: a game that draws nothing reports its own first frame. */
window.dispatchEvent(new Event('gm-frame-ready'));
