import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Patch } from '@ogm/contracts/bridge';
import type { ArenaUpdate, ControlDecl, GameManifest, PlacementResult, SaveData } from '@ogm/contracts/game';

import type {
  CheckContext,
  FramePoint,
  GameSource,
  GameText,
  OpenOptions,
  Session,
  SuspendObservation,
  TargetHit,
} from '../src/types.js';

type Design = {
  globals: { 'player.speed': number; [id: string]: unknown };
  entities: Record<string, { id: string; prefab: string; props?: Props }>;
};
type Position = [number, number, number];
type Props = { pose?: { position: Position } };
type State = { x: number; score: number; entities: string[]; rules?: Record<string, unknown> };

/** What the SDK names for a game with every hook that the editor knows here. */
const SUPPORT = ['project', 'track', 'arena', 'scene', 'action', 'test', 'mark'];

/** One deliberately broken behaviour per check; the default script is a conformant game. */
export type FakeScript = {
  manifest?: Partial<GameManifest>;
  controls?: ControlDecl[];
  /** C2: an apply that also changes unrelated state. */
  applyLeaks?: boolean;
  /** C2: the design schema wants a pick in every asset slot. */
  refusesEmptySlot?: boolean;
  /** C3: restore drops `score`. */
  restoreDropsScore?: boolean;
  /** C3, C4: an imported game does not start from a save. */
  refusesStartSave?: boolean;
  /** C4: an older save fails to migrate. */
  migrateThrows?: boolean;
  /** C4: the migrated save the game writes disagrees with the state it restored. */
  migrationDiverges?: boolean;
  /** C4: an older save is accepted but nothing is migrated or written. */
  migrateIgnored?: boolean;
  /** C4: the game writes a current-version save at boot. */
  bootSave?: boolean;
  /** C5: boot needs this capability. */
  requires?: string;
  /** C6: steps run while paused. */
  ignoresPause?: boolean;
  /** C7: where the player is picked, normalized. */
  player?: { nx: number; ny: number };
  /** C7: the player is never picked (off screen). */
  playerHidden?: boolean;
  colours?: number;
  /** C7: `renderGameToText` reports no players. */
  noPlayers?: boolean;
  /** C8: the published build answers `test.*`. */
  publishedAnswersTest?: boolean;
  /** C8: globals left on a published window. */
  publishedGlobals?: string[];
  /** C9: sessions are not deterministic. */
  nondeterministic?: boolean;
  /** C11: the game has no `validatePlacement`. */
  placementUnsupported?: boolean;
  /** C11: a placed entity survives the revert. */
  placementSticks?: boolean;
  /** C15: a moved thing, or only this one, stays where it was first. */
  stuckThing?: true | string;
  /** C15: closing the arena does not give the player's run back. */
  arenaKeepsScore?: boolean;
  /** The score the game starts with. */
  bootScore?: number;
  /** C16: hooks the game lacks, by their name in `ready.editor`. */
  lacks?: string[];
  /** C15: the arena counts what it sets up, until it closes. */
  arenaCounts?: boolean;
  /** C15: placement hooks that know only the pieces of the level. */
  knowsOnly?: string;
  /** C15: another view once the game is edited and drawn: a point is this many times further out. */
  editZoom?: number;
  /** C16: how many moments are refused before one can be marked. */
  refusesMarks?: number;
  /** C15, C16: an SDK from before `ready.editor`. */
  olderSdk?: boolean;
  /** C16: going back to a moment leaves the score. */
  rewindKeepsScore?: boolean;
  /** C12: the tap step after which the game asks for no Back. */
  noBackAfter?: string;
  suspendElapsedMs?: number;
  suspendWithoutAck?: boolean;
  suspendWithoutSave?: boolean;
  missingStep?: string;
  /** C17: this control is accepted and read by nothing. */
  deadControl?: string;
  /** C17: the state repeats the settings, and nothing acts on them. */
  printsSettings?: boolean;
  /** The start states that the game declares. */
  scenarios?: string[];
  /** C17: this control does something only in this scenario. */
  onlyIn?: string;
  /** C17: a spark somewhere else in each picture. */
  sparks?: boolean;
  /** C2: a change in the running game, or only one of this control, starts the scene over. */
  wrongApplies?: true | string;
  /** C2: the design wants `rules.low` to stay below `rules.high`. */
  refusesCrossing?: boolean;
};

export const SPEED: ControlDecl = {
  id: 'player.speed',
  label: 'Player speed',
  scope: 'global',
  path: '/globals/player.speed',
  widget: { kind: 'slider', min: 1, max: 10 },
  default: 4,
};

/** A rule of the fake game, whose state shows every global that is not the player's speed. */
export const TARGETING: ControlDecl = {
  id: 'rules.targeting',
  label: 'Targeting',
  scope: 'global',
  path: '/globals/rules.targeting',
  widget: { kind: 'toggle' },
  default: false,
};

export const MANIFEST: GameManifest = {
  id: 'fake',
  sdk: '*',
  title: 'Fake',
  inputs: { actions: { move: 'axis' } },
  presentation: { orientation: 'landscape', minLogical: { w: 640, h: 360 }, fit: 'fixed' },
  view: 'side',
  dimension: '2d',
  capabilities: ['audio'],
  palette: {
    categories: [{ id: 'level', label: 'Level', kind: 'items' }],
    items: [{ prefab: 'platform', label: 'Platform', category: 'level' }],
  },
  tools: ['select', 'place'],
  gizmos: {},
  saves: true,
  overrides: { aliases: {}, retired: [] },
};

export const DESIGN: Design = {
  globals: { 'player.speed': 4 },
  entities: { platform_01: { id: 'platform_01', prefab: 'platform' } },
};

/** The design the game boots with: a default for each of its global controls. */
function fakeDesign(script: FakeScript): Design {
  const design = structuredClone(DESIGN);
  for (const { id, scope, default: value } of script.controls ?? []) if (scope === 'global') design.globals[id] = value;
  return design;
}

let sessionsCreated = 0;

export class FakeSession implements Session {
  readonly manifest: GameManifest;
  closed = false;
  readonly support?: readonly string[];
  private readonly at = new Map<string, Position>();
  private marked?: { state: State; tick: number };
  private arenaScore?: number;
  readonly scans: number[] = [];
  private tick = 0;
  private paused = false;
  private design: Design;
  private state: State = { x: 0, score: 0, entities: ['platform_01'] };
  private readonly written: SaveData<unknown>[] = [];
  private readonly salt = (sessionsCreated += 1);

  constructor(
    private readonly script: FakeScript,
    readonly options: OpenOptions,
  ) {
    this.manifest = { ...MANIFEST, ...script.manifest };
    if (!script.olderSdk) this.support = SUPPORT.filter((name) => !script.lacks?.includes(name));
    this.design = fakeDesign(script);
    this.state.score = script.bootScore ?? 0;
    this.showRules();
    if (script.requires && !options.capabilities.includes(script.requires)) {
      throw new Error(`boot failed: ${script.requires} is missing`);
    }
    if (options.save) {
      if (script.refusesStartSave) throw new Error('boot failed: save_restore_failed');
      this.state = structuredClone(options.save.data) as State;
    }
    if (script.bootSave) this.written.push({ saveSchemaVersion: 1, data: structuredClone(this.state) });
  }

  /** The state has every global that the game reads, except the player's speed, which shows in `x`. */
  private showRules(): void {
    if (this.script.onlyIn !== undefined && this.script.onlyIn !== this.options.scenario) return;
    const read = Object.entries(this.design.globals).filter(
      ([id]) => id !== 'player.speed' && id !== this.script.deadControl,
    );
    const used = read.map(([id, value]) => [id, this.script.printsSettings ? value : { used: value }]);
    if (used.length > 0) this.state.rules = structuredClone(Object.fromEntries(used));
  }

  private lastTap = '';

  async tap(step: string): Promise<void> {
    if (step === this.script.missingStep) throw new Error(`no "${step}" to tap`);
    this.lastTap = step;
  }

  async backShown(): Promise<boolean> {
    return this.lastTap !== this.script.noBackAfter;
  }

  async advanceTime(ms: number): Promise<void> {
    if (this.paused && !this.script.ignoresPause) return;
    const steps = Math.floor(ms / (1000 / 60) + 1e-9);
    this.tick += steps;
    this.state.x += steps * this.design.globals['player.speed'] + (this.script.nondeterministic ? this.salt : 0);
    this.state.score += steps;
  }

  async setSeed(): Promise<void> {}

  async press(): Promise<void> {}

  async picture(): Promise<string> {
    return JSON.stringify({ x: this.state.x, spark: this.script.sparks ? Math.random() : 0 });
  }

  async changedPixels(before: string, after: string): Promise<number> {
    const [left, right] = [JSON.parse(before), JSON.parse(after)];
    return (left.x === right.x ? 0 : 400) + (left.spark === right.spark ? 0 : 60);
  }

  async text(): Promise<GameText> {
    if (this.options.build === 'published' && !this.script.publishedAnswersTest) {
      throw new Error('published builds refuse test requests');
    }
    const players = this.script.noPlayers ? [] : [{ id: 'p1' }];
    return { coords: '2d', tick: this.tick, mode: 'play', state: structuredClone(this.state), players };
  }

  async applyDesign(doc: unknown, patches: Patch[]): Promise<'live' | 'restart-scene'> {
    this.design = structuredClone(doc as Design);
    if (this.script.applyLeaks) this.state.score += 1;
    const empty = Object.values(this.design.globals).some((value) => value === null || String(value) === '');
    if (this.script.refusesEmptySlot && empty) throw new Error('design refused');
    this.showRules();
    const rules = this.design.globals;
    if (this.script.refusesCrossing && Number(rules['rules.low']) + 1 > Number(rules['rules.high']))
      throw new Error('low must stay below high');
    const ids = Object.keys(this.design.entities);
    this.stand(Object.values(this.design.entities).map(({ id, props }) => ({ id, position: props?.pose?.position })));
    this.state.entities = this.script.placementSticks ? [...new Set([...this.state.entities, ...ids])] : ids;
    const { wrongApplies } = this.script;
    const isScene =
      wrongApplies === true || patches.some(({ path }) => path[0] === 'entities' || path[1] === wrongApplies);
    return isScene ? 'restart-scene' : 'live';
  }

  async restore(save: SaveData<unknown>): Promise<void> {
    if (save.saveSchemaVersion === 0) {
      if (this.script.migrateThrows) throw new Error('save_unsupported');
      if (this.script.migrateIgnored) return;
      this.state = { x: 0, score: 0, entities: [] };
      const written = structuredClone(this.state);
      if (this.script.migrationDiverges) written.score += 1;
      this.written.push({ saveSchemaVersion: 1, data: written });
      return;
    }
    const data = structuredClone(save.data) as State;
    if (this.script.restoreDropsScore) delete (data as Partial<State>).score;
    this.state = data;
  }

  async pause(): Promise<void> {
    this.paused = true;
    this.written.push({ saveSchemaVersion: 1, data: structuredClone(this.state) });
  }

  async suspend(): Promise<SuspendObservation> {
    if (this.script.suspendWithoutAck) throw new Error('no acknowledgement');
    const elapsedMs = this.script.suspendElapsedMs ?? 10;
    if (this.script.suspendWithoutSave) return { elapsedMs };
    await this.pause();
    return { elapsedMs, save: this.written.at(-1) };
  }

  async resume(): Promise<void> {
    this.paused = false;
  }

  async saves(): Promise<SaveData<unknown>[]> {
    return structuredClone(this.written);
  }

  async idle(): Promise<void> {
    if (this.script.ignoresPause) await this.advanceTime(50);
  }

  async validatePlacement(prefab: string): Promise<{ ok: boolean; reason?: string }> {
    const { knowsOnly = prefab } = this.script;
    if (prefab !== knowsOnly) return { ok: false, reason: 'unknown prefab' };
    return this.script.placementUnsupported ? { ok: false, reason: 'placement is not supported' } : { ok: true };
  }

  /** Puts things where they belong and takes the others away. */
  private stand(things: { id: string; position?: Position }[]): void {
    for (const id of this.at.keys())
      if (!this.script.placementSticks && !things.some((thing) => thing.id === id)) this.at.delete(id);
    for (const { id, position } of things)
      if (position && !(this.at.has(id) && [true, id].includes(this.script.stuckThing ?? '')))
        this.at.set(id, position);
  }

  private editing = false;
  private zoom = 1;
  async setMode(): Promise<void> {
    this.editing = true;
  }

  async draw(): Promise<void> {
    if (this.editing) this.zoom = this.script.editZoom ?? 1;
  }

  async project({ x, y }: FramePoint): Promise<Position> {
    return [x * 100 * this.zoom, y * 100 * this.zoom, 0];
  }

  async places(ids: readonly string[]): Promise<Record<string, FramePoint | null>> {
    await this.draw();
    const placeOf = (id: string) => {
      const at = this.at.get(id);
      return at ? { x: at[0] / 100 / this.zoom, y: at[1] / 100 / this.zoom } : null;
    };
    return Object.fromEntries(ids.map((id) => [id, placeOf(id)]));
  }

  async arena({ phase, layout }: ArenaUpdate): Promise<void> {
    this.arenaScore ??= this.state.score;
    this.stand(layout);
    const isOpen = phase !== 'close';
    if (isOpen && this.script.arenaCounts) this.state.x += 1;
    else if (this.script.arenaCounts) this.state.x = 0;
    this.state.score = this.script.arenaKeepsScore || isOpen ? 0 : this.arenaScore;
  }

  private refused = 0;
  async mark(): Promise<PlacementResult> {
    if (this.refused < (this.script.refusesMarks ?? 0)) {
      this.refused += 1;
      return { ok: false, reason: 'not safe to save' };
    }
    this.marked = structuredClone({ state: this.state, tick: this.tick });
    return { ok: true };
  }

  async again(): Promise<PlacementResult> {
    const { score } = this.state;
    this.tick = this.marked!.tick;
    this.state = { ...structuredClone(this.marked!.state), ...(this.script.rewindKeepsScore && { score }) };
    return { ok: true };
  }

  async scan(n: number): Promise<TargetHit[]> {
    this.scans.push(n);
    if (this.script.playerHidden) return [];
    const { nx, ny } = this.script.player ?? { nx: 0.5, ny: 0.5 };
    const cell = 1 / n;
    return [{ id: 'p1', nx: Math.floor(nx / cell) * cell + cell / 2, ny: Math.floor(ny / cell) * cell + cell / 2 }];
  }

  async still(): Promise<{ colours: number }> {
    return { colours: this.script.colours ?? 40 };
  }

  async globals(): Promise<string[]> {
    return this.options.build === 'published' ? (this.script.publishedGlobals ?? []) : ['__gm'];
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

export function fakeGame(script: FakeScript = {}): GameSource {
  return {
    dir: '/fake',
    manifest: { ...MANIFEST, ...script.manifest },
    controls: script.controls ?? [SPEED],
    design: fakeDesign(script) as unknown as Record<string, unknown>,
    entityIds: Object.keys(DESIGN.entities),
    scenarios: script.scenarios,
    hasMigrateOverride: false,
  };
}

/** A check context over fake sessions; `sessions` records every session opened. */
export function fakeContext(
  script: FakeScript = {},
  overrides: Partial<CheckContext> = {},
): CheckContext & { sessions: FakeSession[] } {
  const sessions: FakeSession[] = [];
  return {
    game: fakeGame(script),
    sessions,
    async open(options = {}) {
      const session = new FakeSession(script, {
        build: 'test',
        capabilities: MANIFEST.capabilities,
        viewport: { width: 1280, height: 720 },
        safe: { top: 0, right: 0, bottom: 0, left: 0 },
        ...options,
      });
      sessions.push(session);
      return session;
    },
    publishedBundle: [{ path: 'assets/index.js', text: 'console.log("game")' }],
    outDir: mkdtempSync(join(tmpdir(), 'gm-sdk-test-')),
    ...overrides,
  };
}
