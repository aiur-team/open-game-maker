import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Patch } from '@ogm/contracts/bridge';
import type { ControlDecl, GameManifest, SaveData } from '@ogm/contracts/game';

import type {
  CheckContext,
  GameSource,
  GameText,
  OpenOptions,
  Session,
  SuspendObservation,
  TargetHit,
} from '../src/types.js';

type Design = { globals: { 'player.speed': number }; entities: Record<string, { id: string; prefab: string }> };
type State = { x: number; score: number; entities: string[] };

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
  /** C12: the tap step after which the game asks for no Back. */
  noBackAfter?: string;
  suspendElapsedMs?: number;
  suspendWithoutAck?: boolean;
  suspendWithoutSave?: boolean;
  missingStep?: string;
};

export const SPEED: ControlDecl = {
  id: 'player.speed',
  label: 'Player speed',
  scope: 'global',
  path: '/globals/player.speed',
  widget: { kind: 'slider', min: 1, max: 10 },
  default: 4,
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

let sessionsCreated = 0;

export class FakeSession implements Session {
  readonly manifest: GameManifest;
  closed = false;
  readonly scans: number[] = [];
  private tick = 0;
  private paused = false;
  private design: Design = structuredClone(DESIGN);
  private state: State = { x: 0, score: 0, entities: ['platform_01'] };
  private readonly written: SaveData<unknown>[] = [];
  private readonly salt = (sessionsCreated += 1);

  constructor(
    private readonly script: FakeScript,
    readonly options: OpenOptions,
  ) {
    this.manifest = { ...MANIFEST, ...script.manifest };
    if (script.requires && !options.capabilities.includes(script.requires)) {
      throw new Error(`boot failed: ${script.requires} is missing`);
    }
    if (options.save) {
      if (script.refusesStartSave) throw new Error('boot failed: save_restore_failed');
      this.state = structuredClone(options.save.data) as State;
    }
    if (script.bootSave) this.written.push({ saveSchemaVersion: 1, data: structuredClone(this.state) });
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
    const ids = Object.keys(this.design.entities);
    this.state.entities = this.script.placementSticks ? [...new Set([...this.state.entities, ...ids])] : ids;
    return patches.some((patch) => patch.path[0] === 'entities') ? 'restart-scene' : 'live';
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

  async validatePlacement(): Promise<{ ok: boolean; reason?: string }> {
    return this.script.placementUnsupported ? { ok: false, reason: 'placement is not supported' } : { ok: true };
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
    design: structuredClone(DESIGN) as unknown as Record<string, unknown>,
    entityIds: Object.keys(DESIGN.entities),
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
