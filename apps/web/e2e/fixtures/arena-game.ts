import type { Hd2dSceneConfig } from '@gm/sdk/hd2d';
import type { ArenaPlacement, ArenaUpdate, GameInstance, GameModule, PlacementResult, Vec3 } from '@ogm/contracts';
import type { EditorRing, HeldThing } from '@ogm/contracts/game';
import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';

/* From the source, for the parts of `createHd2d` that need no renderer. */
import { arenaWaves, boot } from '../../../../packages/sdk/src/core';
import { linkHd2d } from '../../../../packages/sdk/src/core/hd2d-link';
import { savedScene } from '../../../../packages/sdk/src/hd2d/saved';
import { createCounterGame, type CounterSave } from '../../../../packages/sdk/src/test/fixtures/counter-game';

/*
 * An SDK game with an arena, for Editor v2's specs. Its run counts its steps. The arena is 8 by 16 cells inside walls,
 * with one thing to a cell, and its things walk to the right while it plays. It has no model for an asset named
 * `unshipped`, which only its arena finds out. Where its manifest says it plays waves, a thing at the right wall is down,
 * and the next wave comes when the last one is. Its level has the same floor and walls, and takes everything but a boss.
 */
const COLUMNS = 8;
const ROWS = 16;
const WALL_ROWS = 3;
const isWall = (x: number, z: number) => x === 0 || x === COLUMNS - 1 || z < WALL_ROWS || z === ROWS - 1;

type Design = Partial<DesignDoc>;
let arena: ArenaPlacement[] | undefined;
let level: string[] = [];
/* The waves that are still to come. */
let waves: ArenaPlacement[][] = [];
let playing = false;
/* What the editor set for this test. */
let tests: Record<string, unknown> = {};
/* What the game's own buttons and the keyboard did. */
const actions: string[] = [];
const keys: string[] = [];
let globals: Record<string, unknown> = {};
let selected: string[] = [];
/* The thing held over it, only where a spec has this game draw held things. */
let held: HeldThing | undefined;
const heldStates: string[] = [];
const draws = (window as { __drawsHeld?: boolean }).__drawsHeld === true;

/* A game that draws the rings under its things, or says it will not, or fails at it: only where a spec asks. */
const ringsHow = (window as { __drawsRings?: 'yes' | 'no' | 'fails' }).__drawsRings;
let rings: readonly EditorRing[] = [];
let ringLists = 0;
const drawsRings = {
  drawRings(list: readonly EditorRing[]) {
    ringLists += 1;
    rings = list;
    if (ringsHow === 'fails') throw new Error('no floor');
    return ringsHow === 'yes';
  },
};

/* A build that can go back to a moment, and starts at others, only where a spec asks for it. */
const rewinds = (window as { __rewinds?: boolean }).__rewinds === true;

/* A game that asks for the pause menu as its fight ends, where the player's own run stands until that menu closes. */
const asksForMenu = (window as { __asksForMenu?: boolean }).__asksForMenu === true;
let waitsForMenu = false;
addEventListener('gm-menu-resume', () => (waitsForMenu = false));

/* A scene with a light, which tints its floor, and every light the editor sent it to look at. */
const own = (window as { __light?: Hd2dSceneConfig }).__light;
const lights: { doc: Hd2dSceneConfig; weather?: string }[] = [];
let light = own;
let weather: string | undefined = 'clear';
function hasLight(base: Hd2dSceneConfig) {
  const saved = savedScene('forest', base);
  light = saved.scene;
  const link = linkHd2d({
    state: () => ({ ...saved.report, doc: light, weather }),
    apply(doc, preview) {
      light = doc as Hd2dSceneConfig;
      weather = preview ?? weather;
      lights.push({ doc: light, weather });
      link.changed();
    },
  });
  saved.follow((doc) => {
    light = doc;
    link.changed();
  });
}

const { module } = createCounterGame();
const manifest = await (await fetch('./manifest.json')).json();
const game: GameModule<Design, CounterSave> = {
  ...module,
  manifest,
  designSchema: DesignDocSchema.partial(),
  controls: manifest.controls,
  ...(rewinds && {
    scenarios: { 'boss-floor': () => ({ saveSchemaVersion: 1, data: { counter: 5_000, entities: {}, players: [] } }) },
  }),
  async mount(host, _design, save) {
    const instance: GameInstance<never, CounterSave> = await module.mount(host, { speed: 1, entities: {} }, save);
    const drawsHeld = {
      drawHeld(thing: HeldThing) {
        if (heldStates.at(-1) !== thing.state) heldStates.push(thing.state);
        held = thing.state === 'over' || thing.state === 'refused' ? thing : undefined;
        /* It has nothing to stand a thing on where there is no floor. */
        return held?.position != null;
      },
    };
    return Object.assign(instance, draws ? drawsHeld : {}, ringsHow ? drawsRings : {}, {
      rewinds,
      applyDesign({ entities = {}, globals: values = {} }: Design) {
        globals = values;
        level = Object.values(entities).map(({ prefab }) => prefab);
        return 'live' as const;
      },
      liveEdit: { setMode() {}, applyScene() {} },
      editorArena({ phase, layout }: ArenaUpdate) {
        if (phase !== 'close' && layout.some(({ asset }) => asset?.includes('unshipped')))
          throw new Error('This build has no model for it.');
        if (asksForMenu && playing && phase !== 'play') {
          waitsForMenu = true;
          host.requestPause?.();
        }
        playing = phase === 'play';
        const ids = playing && manifest.editor?.waves ? arenaWaves(layout) : [];
        waves = ids.map((wave) => layout.filter(({ id }) => wave.includes(id)));
        arena = phase === 'close' ? undefined : (waves.shift() ?? layout);
      },
      setTest: (values: Record<string, unknown>) => void (tests = values),
      editorAction: (id: string) => void actions.push(id),
      screenToWorld(nx: number, ny: number): Vec3 | null {
        const [x, z] = [Math.floor(nx * COLUMNS), Math.floor(ny * ROWS)];
        const taken = arena?.some(({ position }) => position[0] === x && position[2] === z);
        return isWall(x, z) || taken ? null : [x, 0, z];
      },
      validatePlacement: (prefab: string): PlacementResult =>
        prefab === 'boss' ? { ok: false, reason: 'It has its own room.' } : { ok: true },
      worldToScreen(id: string) {
        const thing = arena?.find((placed) => placed.id === id);
        return thing ? { x: (thing.position[0] + 0.5) / COLUMNS, y: (thing.position[2] + 0.5) / ROWS } : null;
      },
      setSelection: (ids: string[]) => void (selected = ids),
    });
  },
};

const runtime = await boot(game, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
if (own) hasLight(own);
runtime.onStep(() => {
  if (arena) {
    if (playing && tests['test.still'] !== true) for (const thing of arena) thing.position[0] += 0.02;
    if (waves.length && arena.every(({ position }) => position[0] >= COLUMNS - 1)) arena = waves.shift();
    return;
  }
  if (waitsForMenu) return;
  const save = runtime.instance.serialize();
  save.data.counter += 1;
  runtime.instance.restore(save);
});
/** What the SDK says a placed thing looks like. */
const tintOf = ({ enemy, asset, thing }: ArenaPlacement) =>
  runtime.looks.of({ kind: enemy, asset, tint: thing?.tint }).tint;
const state = () => {
  const run = runtime.instance.serialize().data.counter;
  return {
    rate: runtime.timeRate,
    run,
    arena,
    tints: arena?.map(tintOf),
    level,
    playing,
    tests,
    globals,
    actions,
    keys,
    selected,
    held,
    heldStates,
    rings,
    ringLists,
    light,
    lights,
    weather,
  };
};
export type ArenaGameState = ReturnType<typeof state>;
Object.assign(window, { __arenaGame: state });

addEventListener('keydown', ({ code }) => keys.push(code));

const canvas = document.body.appendChild(document.createElement('canvas'));
Object.assign(canvas.style, { position: 'fixed', inset: 0 });
const context = canvas.getContext('2d')!;
runtime.onFrame(() => {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const [w, h] = [innerWidth / COLUMNS, innerHeight / ROWS];
  if (light) {
    const { ambient, grade } = light.lighting;
    context.fillStyle = `hsl(${35 - (grade?.temperature ?? 0) * 30} 60% ${ambient.intensity * 60}%)`;
    context.fillRect(0, 0, innerWidth, innerHeight);
  }
  if (!arena) {
    context.font = '24px sans-serif';
    context.fillStyle = 'white';
    context.fillText(`Run ${state().run}`, w, h * WALL_ROWS);
    return;
  }
  for (let z = 0; z < ROWS; z += 1)
    for (let x = 0; x < COLUMNS; x += 1) {
      context.fillStyle = isWall(x, z) ? 'dimgray' : 'tan';
      context.fillRect(x * w, z * h, w - 1, h - 1);
    }
  if (held?.position) {
    /* Its idle: it breathes. */
    context.fillStyle = held.state === 'over' ? 'gold' : 'crimson';
    context.beginPath();
    const radius = w / 4 + Math.sin(performance.now() / 200) * (w / 12);
    context.arc((held.position[0] + 0.5) * w, (held.position[2] + 0.5) * h, radius, 0, 2 * Math.PI);
    context.fill();
  }
  for (const { id, at, width, height, line, color } of rings) {
    const spot = at ?? runtime.instance.worldToScreen!(id);
    if (!spot) continue;
    context.strokeStyle = color;
    context.lineWidth = line;
    context.beginPath();
    context.ellipse(
      spot.x * innerWidth,
      spot.y * innerHeight,
      (width - line) / 2,
      (height - line) / 2,
      0,
      0,
      2 * Math.PI,
    );
    context.stroke();
  }
  for (const placed of arena) {
    const { position } = placed;
    context.fillStyle = tintOf(placed) ?? 'seagreen';
    context.beginPath();
    context.arc((position[0] + 0.5) * w, (position[2] + 0.5) * h, w / 3, 0, 2 * Math.PI);
    context.fill();
  }
});
// The games host's frame observer reports a real game's first drawn frame; see solo-sdk-game.ts.
window.dispatchEvent(new Event('gm-frame-ready'));
