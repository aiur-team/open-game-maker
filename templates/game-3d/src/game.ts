import { isFree, slide, type Solids } from '@gm/sdk/motion';
import type {
  ActionValue,
  GameInstance,
  GameModule,
  HostApi,
  SaveData,
  SceneDoc,
  TargetRef,
  Vec3,
} from '@ogm/contracts';
import { z } from 'zod';

import type { Runtime } from '@gm/sdk/core';

import { createArena, type Arena, type Walker } from './arena.js';
import { controls, manifest } from './manifest.js';
import { DEFAULT_PLAN, findings, isOver, planOf, solidBoxes, type Plan } from './plan.js';
import { putPlayer } from './play-from.js';

export interface LevelDesign {
  schemaVersion: 1;
  globals: { 'player.speed': number; 'player.jump': number; 'sound.music': { id: string }[] };
  entities: Record<string, SceneryEntity>;
}

export interface SceneryEntity {
  id: string;
  prefab: `scenery:${string}`;
  level: string;
  origin: 'build' | 'creator';
  props: Record<string, unknown>;
}

export interface PlayerState {
  id: string;
  playerIndex: number;
  position: Vec3;
  velocity: Vec3;
}

export interface GameSave {
  tick: number;
  players: Record<string, PlayerState>;
  /** The drawn place they are in. Without one they are in the room every new game has. */
  place?: string;
}

export interface SceneAdapter {
  pick(nx: number, ny: number): TargetRef[];
  screenToWorld(nx: number, ny: number, selected?: string, prefab?: string): Vec3 | null;
  worldToScreen(id: string): { x: number; y: number } | null;
}

export const DEFAULT_DESIGN: LevelDesign = {
  schemaVersion: 1,
  globals: { 'player.speed': 4, 'player.jump': 5, 'sound.music': [] },
  entities: {},
};

const FIXED_DT = 1 / 60;
const GRAVITY = -9.81;
export const PLAYER_GROUND_Y = 1;
export const PLAYER_RADIUS = 0.4;

export const levelDesignSchema: z.ZodType<LevelDesign> = z.object({
  schemaVersion: z.literal(1).default(1),
  globals: z
    .looseObject({
      'player.speed': z.number().min(1).max(10).default(4),
      'player.jump': z.number().min(3).max(9).default(5),
      'sound.music': z.array(z.looseObject({ id: z.string() })).default([]),
    })
    .default(() => structuredClone(DEFAULT_DESIGN.globals)),
  entities: z
    .record(
      z.string(),
      z.object({
        id: z.string(),
        prefab: z.templateLiteral(['scenery:', z.string()]),
        level: z.string().min(1),
        origin: z.enum(['build', 'creator']),
        props: z.record(z.string(), z.unknown()),
      }),
    )
    .default(() => structuredClone(DEFAULT_DESIGN.entities)),
});

/** A player on a start of the place, or in the middle of a drawing that has none yet. */
function spawnPlayer({ starts, cells }: Plan, playerIndex: number, playerId: string): PlayerState {
  const { x, y } = starts[playerIndex % Math.max(1, starts.length)] ?? cells[0] ?? { x: 0, y: 0 };
  return { id: playerId, playerIndex, position: [x, PLAYER_GROUND_Y, y], velocity: [0, 0, 0] };
}

const refusal = (plan: Plan) => {
  const { refused } = findings(plan);
  return refused === undefined ? undefined : { refused };
};

/** A copy of a run. Anything else throws, so that the player is asked and his unreadable save is kept. */
function cloneSave(state: GameSave): GameSave {
  if (!state?.players) throw new Error('This is no save of this game');
  return structuredClone(state);
}

export function createGame(): {
  module: GameModule<LevelDesign, GameSave>;
  state(): GameSave;
  /** The enemies of the editor's test arena. */
  walkers(): readonly Walker[];
  design(): LevelDesign;
  /** Runs what moves by itself, jumps and the test arena, on the clock of the game. */
  attachSteps(runtime: Pick<Runtime<LevelDesign, GameSave>, 'onStep'>): void;
  attachScene(adapter: SceneAdapter): void;
  onDesignChange(listener: (design: LevelDesign) => void): () => void;
  /** The place now, and every other one from then on. */
  onPlace(listener: (plan: Plan) => void): () => void;
  setSceneryAssetValidator(validate: (id: string) => boolean): void;
  setSceneryImageValidator(validate: (id: string) => boolean): void;
  /** The last bridge `editor.camera`; `undefined` keeps the manifest rig. */
  camera(): { mode: 'follow' | 'free'; target?: string } | undefined;
  /** A player's world position; the default player's when `id` is absent. */
  position(id?: string): Vec3 | undefined;
  /** Where `editor.camera` follow looks: `target`, else the default player once it is gone, else the origin. */
  followPosition(target?: string): Vec3;
} {
  let design = structuredClone(DEFAULT_DESIGN);
  const designListeners = new Set<(next: LevelDesign) => void>();
  const placeListeners = new Set<(plan: Plan) => void>();
  let plan = DEFAULT_PLAN;
  const places = new Map<string | undefined, Plan>([[undefined, DEFAULT_PLAN]]);
  let boxes = solidBoxes(plan);
  let validSceneryAsset: (id: string) => boolean = () => false;
  let isSceneryImage: (id: string) => boolean = () => false;
  let state: GameSave = { tick: 0, players: {} };
  let scene: SceneAdapter | undefined;
  let selectedId: string | undefined;
  let arena: Arena | undefined;
  const stops: (() => void)[] = [];
  let camera: { mode: 'follow' | 'free'; target?: string } | undefined;

  const position = (id = 'player_0'): Vec3 | undefined => {
    const player = state.players[id];
    return player && [...player.position];
  };

  const show = (next: Plan) => {
    if (next === plan) return;
    plan = next;
    boxes = solidBoxes(plan);
    for (const listener of placeListeners) listener(plan);
  };
  /** The players on the starts of a drawing. Nothing of the last place goes along. */
  const startIn = (doc: SceneDoc) => {
    const next = planOf(doc);
    places.set(doc.scene, next);
    show(next);
    state.place = doc.scene;
    for (const { id, playerIndex } of Object.values(state.players))
      state.players[id] = spawnPlayer(plan, playerIndex, id);
  };
  /** Goes on where a saved run was. In a place that is gone, or where a wall stands now, a player starts again. */
  const goOn = (saved: GameSave) => {
    const { place } = state;
    state = cloneSave(saved);
    const known = places.get(saved.place);
    if (known) show(known);
    else if (place === undefined) delete state.place;
    else state.place = place;
    for (const { id, playerIndex, position } of Object.values(state.players)) {
      const body = { x: position[0], y: position[2], radius: PLAYER_RADIUS };
      if (!known || !isFree(body, { boxes })) state.players[id] = spawnPlayer(plan, playerIndex, id);
    }
  };
  /** Every place the creator put into the game, and a new run in one of them. */
  const readPlaces = async ({ scenes, rng }: HostApi) => {
    const pool = (await scenes?.list().catch(() => undefined)) ?? [];
    const heads = await Promise.all(pool.map((entry) => scenes!.read(entry).catch(() => undefined)));
    const drawn = heads.flatMap((head) => (head ? { id: head.doc.scene, plan: planOf(head.doc) } : []));
    const playable = drawn.filter((one) => !findings(one.plan).refused);
    for (const one of playable) places.set(one.id, one.plan);
    const first = playable[playable.length > 1 ? rng.int(playable.length) : 0];
    if (!first) return;
    show(first.plan);
    state.place = first.id;
  };

  /** What stops everybody who walks. Put more here, and it is solid: `boxes`, `circles` or whole cells. */
  const solids = (): Solids => ({ boxes });

  const fallAndLand = () => {
    for (const player of Object.values(state.players)) {
      if (player.position[1] <= PLAYER_GROUND_Y && player.velocity[1] <= 0) continue;
      const verticalVelocity = player.velocity[1] + GRAVITY * FIXED_DT;
      const y = Math.max(PLAYER_GROUND_Y, player.position[1] + verticalVelocity * FIXED_DT);
      player.position = [player.position[0], y, player.position[2]];
      player.velocity = [player.velocity[0], y === PLAYER_GROUND_Y ? 0 : verticalVelocity, player.velocity[2]];
    }
  };

  const module: GameModule<LevelDesign, GameSave> = {
    manifest,
    designSchema: levelDesignSchema,
    controls,
    async mount(host: HostApi, initialDesign: LevelDesign, save?: SaveData<GameSave>) {
      design = structuredClone(initialDesign);
      await readPlaces(host);
      state.players = { player_0: spawnPlayer(plan, 0, 'player_0') };
      if (save?.data) goOn(save.data);

      stops.push(
        host.input.on('move', (value: ActionValue) => {
          if (typeof value !== 'object' || value === null || !('x' in value) || !('y' in value)) return;
          const player = state.players.player_0;
          if (!player) return;
          const speed = design.globals['player.speed'];
          const vx = value.x * speed;
          const vz = value.y * speed;
          player.velocity = [vx, player.velocity[1], vz];
          const [x, y, z] = player.position;
          const to = slide({ x, y: z, radius: PLAYER_RADIUS }, { x: vx * FIXED_DT, y: vz * FIXED_DT }, solids());
          player.position = [to.x, y, to.y];
          state.tick += 1;
        }),
        host.input.on('jump', (value: ActionValue) => {
          const player = state.players.player_0;
          if (value !== true || !player || player.position[1] > PLAYER_GROUND_Y) return;
          player.velocity = [player.velocity[0], design.globals['player.jump'], player.velocity[2]];
        }),
      );

      arena = createArena(host, {
        player: () => state.players.player_0,
        restart: () => void (state.players.player_0 = spawnPlayer(plan, 0, 'player_0')),
        globals: () => design.globals,
        solids,
      });

      const instance: GameInstance<LevelDesign, GameSave> = {
        ...arena.hooks,
        pause() {},
        resume() {},
        dispose() {
          for (const stop of stops.splice(0)) stop();
        },
        applyDesign(next: LevelDesign) {
          design = structuredClone(next);
          for (const listener of designListeners) listener(structuredClone(design));
          return 'live';
        },
        checkScene: (doc) => findings(planOf(doc)),
        loadScene({ doc }) {
          startIn(doc);
          return refusal(plan);
        },
        tryScene({ doc }, _fields, from) {
          const tried = planOf(doc);
          const refused = refusal(tried);
          if (refused) return refused;
          startIn(doc);
          if (from) putPlayer(state.players.player_0, tried, [from.x - tried.middle.x, 0, from.y - tried.middle.y]);
          return undefined;
        },
        rewinds: true, // The whole simulation is in the save, so the editor can offer "Again".
        serialize: () => ({ saveSchemaVersion: 1, data: cloneSave(state) }),
        restore: (saved: SaveData<GameSave>) => goOn(saved.data),
        migrate(previous: SaveData<unknown>) {
          const value = previous.data as Partial<GameSave>;
          return {
            saveSchemaVersion: 1,
            data: {
              tick: typeof value.tick === 'number' ? value.tick : 0,
              players: value.players ? structuredClone(value.players) : {},
              ...(typeof value.place === 'string' && { place: value.place }),
            },
          };
        },
        pick: (nx, ny) => scene?.pick(nx, ny) ?? [],
        screenToWorld: (nx, ny, prefab) => scene?.screenToWorld(nx, ny, selectedId, prefab) ?? null,
        worldToScreen: (id) => scene?.worldToScreen(id) ?? null,
        playFrom: (position) => putPlayer(state.players.player_0, plan, position),
        setSelection: (ids) => void (selectedId = ids[0]),
        setCamera(mode, target) {
          if (target !== undefined && !position(target)) throw new Error(`unknown camera target ${target}`);
          camera = { mode, target };
        },
        validatePlacement(prefab, pose) {
          const [x, , z] = pose.position;
          if (prefab.startsWith('scenery:')) {
            if (!validSceneryAsset(prefab.slice('scenery:'.length))) return { ok: false, reason: 'asset unavailable' };
            if (
              'scenery.backdrop' in design.globals &&
              design.globals['scenery.backdrop'] &&
              isSceneryImage(prefab.slice('scenery:'.length))
            )
              return { ok: true };
            return !isOver(plan, x, z) ? { ok: true } : { ok: false, reason: 'inside play area' };
          }
          return isOver(plan, x, z) ? { ok: true } : { ok: false, reason: 'outside level bounds' };
        },
        net: {
          spawn(playerIndex, playerId) {
            state.players[playerId] ??= spawnPlayer(plan, playerIndex, playerId);
          },
          despawn(playerId) {
            delete state.players[playerId];
          },
          snapshot: () => ({ tick: state.tick, state: cloneSave(state) }),
          applySnapshot(snapshot) {
            goOn(snapshot.state as GameSave);
          },
          hud(playerIndex) {
            const player = Object.values(state.players).find((candidate) => candidate.playerIndex === playerIndex);
            return { speed: design.globals['player.speed'], player: player?.id ?? '' };
          },
        },
      };
      return instance;
    },
  };

  return {
    module,
    state: () => cloneSave(state),
    walkers: () => arena?.walkers() ?? [],
    design: () => structuredClone(design),
    setSceneryAssetValidator(validate) {
      validSceneryAsset = validate;
    },
    setSceneryImageValidator(validate) {
      isSceneryImage = validate;
    },
    onDesignChange(listener) {
      designListeners.add(listener);
      return () => {
        designListeners.delete(listener);
      };
    },
    onPlace(listener) {
      placeListeners.add(listener);
      listener(plan);
      return () => void placeListeners.delete(listener);
    },
    attachSteps(runtime) {
      stops.push(
        runtime.onStep(() => {
          fallAndLand();
          arena?.step(FIXED_DT);
        }),
      );
    },
    attachScene(adapter) {
      scene = adapter;
    },
    camera: () => (camera ? { ...camera } : undefined),
    position,
    followPosition: (target) => position(target) ?? position() ?? [0, 0, 0],
  };
}
