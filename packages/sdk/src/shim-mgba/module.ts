import type {
  ControlDecl,
  GameInstance,
  GameManifest,
  GameModule,
  HostApi,
  Patch,
  PlayerSettings,
} from '@ogm/contracts';
import { z } from 'zod';

import type { createSramStore } from './sram.js';

/** Base64 battery SRAM, or null before the game has saved. */
export type MgbaSave = string | null;
export type SramStore = Omit<ReturnType<typeof createSramStore>, 'acknowledgeObservation'> & {
  acknowledgeObservation?(save: MgbaSave): void;
};
type PanelState = { id: string; visible: boolean; values?: Record<string, unknown> };

/** What the shim drives: the running emulator behind the OGM bridge. */
export interface MgbaEngine {
  setPaused(paused: boolean): void;
  setSettings(settings: PlayerSettings): void;
  sram: SramStore;
  dispose?(): void;
}

/** Passed to a game's editor hooks: the battery save and a way to tell OGM it changed. */
export interface MgbaEditorContext {
  sram: SramStore;
  /** Emit an OGM checkpoint (the SDK sends `save.write` at once) and refresh the editor panels. */
  saved(): void;
  /** Pick up an in-game save written since the last poll. */
  check(): void;
  /** Checkpoint any pending save and otherwise refresh the editor panels. */
  reannouncePanels?(): void;
}

/**
 * Game-specific parts of an mGBA game. Everything else (pause, settings, saves, input, viewport) is the shim's.
 * A ROM with no editor controls passes only `manifest`.
 */
export interface MgbaGameConfig<D> {
  manifest: GameManifest;
  /** Defaults to an empty design document. */
  designSchema?: z.ZodType<D>;
  controls?: ControlDecl[];
  /** Panel visibility and values for `host.editor.setPanels`, read from the latest SRAM. */
  panels?(sram: Uint8Array | null): readonly PanelState[];
  /** Apply editor changes to the ROM's save; return `'live'` when nothing in it changed. */
  applyDesign?(next: D, patches: Patch[], context: MgbaEditorContext): 'live' | 'restart-scene';
  editorAction?(id: string, context: MgbaEditorContext): void;
}

/** How often the shim checks the ROM's battery RAM for a new in-game save. */
export const SRAM_POLL_MS = 1000;
export const MGBA_SAVE_SCHEMA_VERSION = 1;
const STARTUP_EDITOR_POLLS = 30;

export function createMgbaModule<D>(
  config: MgbaGameConfig<D>,
  engine: MgbaEngine,
  options: { onSramError?(error: unknown): void } = {},
): GameModule<D, MgbaSave> {
  return {
    manifest: {
      ...config.manifest,
      wasmRuntime: { ...config.manifest.wasmRuntime, family: 'emscripten', webgl: true },
    },
    designSchema: config.designSchema ?? (emptyDesignSchema as unknown as z.ZodType<D>),
    controls: config.controls ?? [],
    async mount(host: HostApi): Promise<GameInstance<D, MgbaSave>> {
      const stopSettings = host.settings.onChange(engine.setSettings);
      const syncPanels = () => {
        if (config.panels) host.editor?.setPanels(config.panels(engine.sram.snapshot()));
      };
      const saved = () => {
        host.events.emit('checkpoint', {});
        syncPanels();
      };
      // A changed SRAM is the ROM saving: a checkpoint makes the SDK send save.write at once.
      const check = (): boolean => {
        if (!engine.sram.refresh()) return false;
        saved();
        return true;
      };
      const reannouncePanels = () => {
        if (!check()) syncPanels();
      };
      const context: MgbaEditorContext = { sram: engine.sram, saved, check, reannouncePanels };
      const guarded = (work: () => unknown) => {
        try {
          work();
        } catch (error) {
          if (options.onSramError) options.onSramError(error);
          else throw error;
        }
      };
      let paused = false;
      let startupPolls = STARTUP_EDITOR_POLLS;
      syncPanels();
      // The host can drop editor messages until it receives the manifest during held startup.
      const poll = setInterval(
        () =>
          guarded(() => {
            if (paused && config.panels && startupPolls > 0) reannouncePanels();
            else check();
            if (startupPolls > 0) startupPolls -= 1;
          }),
        SRAM_POLL_MS,
      );
      const onVisibility = () => {
        if (document.visibilityState === 'hidden') guarded(check);
      };
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
      return {
        pause: () => {
          guarded(check);
          paused = true;
          engine.setPaused(true);
        },
        resume: () => {
          paused = false;
          engine.setPaused(false);
          guarded(reannouncePanels);
        },
        dispose() {
          clearInterval(poll);
          stopSettings();
          engine.dispose?.();
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        },
        applyDesign: (next, patches) => {
          const result = config.applyDesign?.(next, patches, context) ?? 'live';
          if (patches.length === 0) reannouncePanels();
          return result;
        },
        editorAction: (id) => config.editorAction?.(id, context),
        serialize: () => ({ saveSchemaVersion: MGBA_SAVE_SCHEMA_VERSION, data: engine.sram.data() }),
        onSaveWritten: ({ data }) => engine.sram.acknowledgeObservation?.(data),
        restore: (save) => {
          engine.sram.restore(save.data);
          syncPanels();
        },
        net: {
          spawn() {},
          despawn() {},
          snapshot: () => ({ tick: 0, state: null }),
          applySnapshot() {},
          hud: () => ({}),
        },
      };
    },
  };
}

/** The design document of a ROM with no editor controls. */
export const emptyDesignSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    globals: z.looseObject({}).prefault({}),
    entities: z.record(z.string(), z.never()).default({}),
  })
  .prefault({});
