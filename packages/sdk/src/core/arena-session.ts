import type { HostToGame } from '@ogm/contracts/bridge';
import type { GameManifest, SaveData } from '@ogm/contracts/game';

import { STEP_MS } from './clock.js';
import type { SendEnvelope } from './host-api.js';
import type { RngState } from './rng.js';
import type { RuntimeImpl } from './runtime.js';

type ArenaEnvelope = Extract<HostToGame, { t: 'editor.arena' }>;
type DesignPatches = Extract<HostToGame, { t: 'design.apply' }>['payload']['patches'];

export function createArenaSession<D, S>(options: {
  getManifest: () => GameManifest;
  send: SendEnvelope;
  getDesign: () => D;
  syncInputHold: (runtime: RuntimeImpl<D, S>) => void;
  pauseForRecovery: (runtime: RuntimeImpl<D, S>) => boolean;
  resumeAfterRecovery: (runtime: RuntimeImpl<D, S>, needsResume: boolean) => void;
  onRestored: () => void;
}) {
  let arenaInputHeld = false;
  let arenaSessionActive = false;
  let arenaRecoveryRequired = false;
  let arenaRecoveryNeedsResume = false;
  let arenaSnapshot: { save: SaveData<S>; rng: RngState; tick: number; accumulatorMs: number } | undefined;
  let arenaCloseCompleted = false;
  let designChanged = false;
  let arenaDesignPatches: DesignPatches = [];
  let lastAppliedLayout: ArenaEnvelope['payload']['layout'] = [];

  return {
    get active() {
      return arenaSessionActive;
    },
    get inputHeld() {
      return arenaInputHeld;
    },
    get needsRecovery() {
      return arenaRecoveryRequired;
    },
    recordDesign(patches: DesignPatches) {
      if (!arenaSessionActive) return;
      designChanged = true;
      arenaDesignPatches.push(...structuredClone(patches));
    },
    apply(active: RuntimeImpl<D, S>, envelope: ArenaEnvelope, roomAttached: boolean) {
      const { phase, operationId } = envelope.payload;
      const sendArenaFailure = (error: unknown) => {
        options.send(
          'error',
          {
            code: `editor_arena_${phase}_failed`,
            message: String(error).slice(0, 1024),
            ...(operationId === undefined ? {} : { operationId }),
          },
          envelope.id,
        );
      };
      if (phase === 'reset' && !arenaSessionActive) {
        // Synchronizing the input hold would discard queued gameplay input.
        sendArenaFailure('no active arena session');
        return;
      }
      const manifest = options.getManifest();
      const declaration = manifest.editorPanels?.find((panel) => panel.id === 'arena')?.arena;
      // The host's optimistic layout can include a placement the game rejected.
      const layout = phase === 'close' ? lastAppliedLayout : envelope.payload.layout;
      const declared = new Set(declaration?.enemies.map((enemy) => enemy.id));
      const acknowledge = () => {
        if ((phase === 'reset' || phase === 'close') && operationId)
          options.send('editor.arenaApplied', { phase, operationId }, envelope.id);
      };
      const holdArenaInput = () => {
        if (arenaInputHeld) return;
        arenaInputHeld = true;
        options.syncInputHold(active);
        const actions = Object.fromEntries(
          Object.entries(manifest.inputs.actions).map(([name, kind]) => [
            name,
            kind === 'button' ? false : kind === 'axis' ? 0 : { x: 0, y: 0 },
          ]),
        );
        active.releaseLocalActions(actions);
      };
      const reportArenaFailure = (error: unknown, holdInput = true) => {
        if (phase === 'close' && arenaSessionActive) {
          if (!arenaRecoveryRequired) {
            arenaRecoveryRequired = true;
            arenaRecoveryNeedsResume = options.pauseForRecovery(active);
          }
          try {
            holdArenaInput();
          } catch {
            // The input hold is set before notifying game listeners of the release.
          }
        } else if (phase !== 'close' && holdInput) holdArenaInput();
        else arenaInputHeld = false;
        options.syncInputHold(active);
        sendArenaFailure(error);
      };
      if (phase !== 'close' && (roomAttached || active.net.inRoom)) {
        reportArenaFailure('arena is unavailable in a room', arenaSessionActive);
        return;
      }
      if (phase !== 'close' && arenaRecoveryRequired) {
        reportArenaFailure('arena recovery must finish before editing', true);
        return;
      }
      try {
        if (phase === 'close' && !arenaSessionActive) {
          arenaInputHeld = false;
          options.syncInputHold(active);
          acknowledge();
          return;
        }
        if (
          !declaration ||
          !active.instance.editorArena ||
          layout.some((item) => !declared.has(item.enemy)) ||
          (phase !== 'reset' && phase !== 'close' && active.mode !== 'edit')
        ) {
          reportArenaFailure('arena is unavailable');
          return;
        }
        if (phase !== 'close' && !arenaSessionActive) {
          try {
            if (active.instance.canSaveNow?.() === false) throw new Error('game state is not safe to save');
            arenaSnapshot = {
              save: structuredClone(active.instance.serialize()),
              rng: active.rng.snapshot(),
              tick: active.clock.tick,
              accumulatorMs: active.clock.alpha * STEP_MS,
            };
            designChanged = false;
            arenaDesignPatches = [];
            arenaCloseCompleted = false;
            arenaSessionActive = true;
          } catch (error) {
            reportArenaFailure(error);
            return;
          }
        }
        try {
          if (phase !== 'play') holdArenaInput();
          if (phase !== 'close' || !arenaCloseCompleted) {
            active.instance.editorArena(structuredClone({ phase, layout }));
            if (phase === 'close') arenaCloseCompleted = true;
            else lastAppliedLayout = structuredClone(layout);
          }
          if (phase === 'close' && arenaSnapshot) {
            active.clock.reset(arenaSnapshot.tick, arenaSnapshot.accumulatorMs);
            active.instance.restore(structuredClone(arenaSnapshot.save));
            active.rng.restore(arenaSnapshot.rng);
            if (designChanged) {
              const design = options.getDesign();
              active.instance.applyDesign(structuredClone(design), structuredClone(arenaDesignPatches));
            }
            active.hooks.resetHistory();
            if (arenaRecoveryRequired) options.resumeAfterRecovery(active, arenaRecoveryNeedsResume);
          }
        } catch (error) {
          reportArenaFailure(error);
          return;
        }
        if (phase === 'close') {
          options.onRestored();
          arenaSnapshot = undefined;
          arenaDesignPatches = [];
          lastAppliedLayout = [];
          arenaCloseCompleted = false;
          arenaSessionActive = false;
          arenaRecoveryRequired = false;
          arenaRecoveryNeedsResume = false;
        }
        arenaInputHeld = phase === 'edit' || phase === 'reset';
        options.syncInputHold(active);
        if (phase === 'play') active.focusLocalInput();
        acknowledge();
        return phase === 'close';
      } catch (error) {
        options.syncInputHold(active);
        options.send('error', { code: 'editor_action_failed', message: String(error) }, envelope.id);
      }
    },
  };
}
