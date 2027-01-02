import {
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Scene,
} from 'three';

import { WALKER_SIZE } from '../../../templates/game-2d/src/arena.js';
import type { TemplateContext } from '../../../templates/game-2d/src/game.js';
import { GROUND_Y, PLAYER_HEIGHT, PLAYER_WIDTH, startsOf } from '../../../templates/game-2d/src/state.js';

/** The colours of templates/game-2d/src/scenes/Level.ts, and the order in which it paints. */
const COLOURS = { ground: 0x303746, platform: 0x727c91, start: 0xe5a34d, player: 0x56c7ff, walker: 0xe0675a };
const ORDER = ['ground', 'platform', 'start', 'player', 'walker'] as const;
type Kind = (typeof ORDER)[number];
const DEPTH = 60;
const LINE = 3;

/**
 * Draws the 2D starter's level with three.js. One unit is one level pixel. Everything stands on one plane: a later thing
 * is only a little nearer to the camera, so it covers an earlier one. `lit` swaps the flat colours for lit ones.
 */
export function createLevelView(lit: boolean) {
  const scene = new Scene();
  scene.background = new Color(0x161922);
  const box = new BoxGeometry(1, 1, 1);
  const Material = lit ? MeshStandardMaterial : MeshBasicMaterial;
  const materials = Object.fromEntries(ORDER.map((kind) => [kind, new Material({ color: COLOURS[kind] })]));
  if (lit) {
    const sun = new DirectionalLight(0xffffff, 2.5);
    sun.position.set(-3, 6, 8);
    scene.add(new HemisphereLight(0xffffff, 0x4d5560, 1.2), sun);
  }
  const level = new Group();
  const starts = new Group();
  const actors = new Map<string, Mesh>();
  scene.add(level, starts);

  /** A rectangle of the level, by its top left corner; `y` grows downwards there and upwards in three.js. */
  const put = (mesh: Mesh, kind: Kind, left: number, top: number, width: number, height: number) => {
    mesh.scale.set(width, height, DEPTH);
    /* On a whole pixel, or an edge would fall between two of them. */
    mesh.position.set(Math.round(left) + width / 2, -(Math.round(top) + height / 2), ORDER.indexOf(kind) - DEPTH / 2);
  };
  const add = (to: Group, kind: Kind, left: number, top: number, width: number, height: number) => {
    const mesh = new Mesh(box, materials[kind]);
    put(mesh, kind, left, top, width, height);
    to.add(mesh);
  };
  const outline = ({ x, y }: { x: number; y: number }) => {
    const [left, top] = [x - PLAYER_WIDTH / 2 - LINE / 2, y - LINE / 2];
    const [width, height] = [PLAYER_WIDTH + LINE, PLAYER_HEIGHT + LINE];
    add(starts, 'start', left, top, width, LINE);
    add(starts, 'start', left, top + height - LINE, width, LINE);
    add(starts, 'start', left, top, LINE, height);
    add(starts, 'start', left + width - LINE, top, LINE, height);
  };

  return {
    scene,
    /** Draws the pieces of the level anew, as the 2D starter does when one changes. */
    setLevel({ design, state }: TemplateContext) {
      level.clear();
      starts.clear();
      add(level, 'ground', 0, GROUND_Y, design.globals['level.width'], 40);
      for (const { x, y, width, height } of state.platforms)
        add(level, 'platform', x - width / 2, y, width, height);
      startsOf(design).forEach(outline);
    },
    sync({ arena, editing, state }: TemplateContext) {
      starts.visible = editing?.() ?? false;
      const shown = new Set<string>();
      const show = (id: string, kind: Kind, left: number, top: number, width: number, height: number) => {
        shown.add(id);
        const mesh = actors.get(id) ?? new Mesh(box, materials[kind]);
        if (!actors.has(id)) scene.add(mesh);
        actors.set(id, mesh);
        put(mesh, kind, left, top, width, height);
      };
      for (const { id, pos } of state.players.values())
        show(`player:${id}`, 'player', pos.x - PLAYER_WIDTH / 2, pos.y, PLAYER_WIDTH, PLAYER_HEIGHT);
      for (const { id, x, y } of arena.walkers)
        show(`walker:${id}`, 'walker', x - WALKER_SIZE / 2, y - WALKER_SIZE, WALKER_SIZE, WALKER_SIZE);
      for (const [id, mesh] of actors) {
        if (shown.has(id)) continue;
        scene.remove(mesh);
        actors.delete(id);
      }
    },
    dispose() {
      box.dispose();
      for (const material of Object.values(materials)) material.dispose();
    },
  };
}
