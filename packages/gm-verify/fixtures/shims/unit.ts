import type { ActionFrame, PlayerSettings, Viewport } from '@ogm/contracts';

import type { StepListener } from '../../../sdk/src/core/clock.js';
import { createShimHostV1 } from '../../../sdk/src/shim-core/host.js';
import type { ShimConformanceFixture, ShimSaveSample } from '../../src/shims/conformance.js';
import { fixtureGame, loadReport, sample, type Fault, type Flavor } from './game.js';
import { rejectInvalidInput } from './stage.js';

export const settingsDefaults: PlayerSettings = { volume: 1, mute: false, textScale: 1, reduceMotion: false };
const viewport: Viewport = {
  w: 320,
  h: 180,
  dpr: 1,
  orientation: 'landscape',
  safe: { top: 0, right: 0, bottom: 0, left: 0 },
};

export function unitFixture(flavor: Flavor, fault?: Fault): ShimConformanceFixture {
  return {
    name: flavor,
    saved: sample,
    stages: true,
    open() {
      const steps = new Set<StepListener>();
      const settings = new Set<(value: PlayerSettings) => void>();
      let startupHold = true;
      let completions = 0;
      let progress = 0;
      let hostPauses = 0;
      let paused = true;
      let action = false;
      let tick = 0;
      let pauseRequested = false;
      const game = fixtureGame(
        flavor,
        () => {
          pauseRequested = true;
        },
        () => undefined,
        undefined,
        fault,
      );
      const shim = createShimHostV1<readonly number[]>(
        {
          onStep: (callback) => {
            steps.add(callback);
            return () => {
              steps.delete(callback);
            };
          },
          send: (event) => {
            if (event === 'load.done') completions += 1;
            if (event === 'load.progress') progress += 1;
          },
          host: {
            capabilities: new Set(),
            viewport: { current: () => viewport, onChange: () => () => undefined },
            settings: {
              onChange(callback) {
                settings.add(callback);
                callback(settingsDefaults);
                return () => {
                  settings.delete(callback);
                };
              },
            },
          },
          hooks: { ready: false },
        },
        { loadReport: () => loadReport },
      );
      game.connect(shim);

      function dispatch(actions: ActionFrame['actions'], cancelPending = false) {
        const frame = { playerIndex: 0, tick: tick++, source: 'gamepad' as const, actions, cancelPending };
        for (const step of steps) step(1 / 60, [frame]);
      }

      function togglePause() {
        if (paused) return;
        hostPauses += 1;
        paused = true;
        game.setPaused(true);
      }

      return {
        observe: () => ({ ...game.observe(), bridgeReady: true, startupHold, completions, progress, hostPauses }),
        releaseStartup() {
          startupHold = false;
          paused = false;
          game.setPaused(false);
        },
        advance: game.advance,
        press(held) {
          action = held;
          if (!paused) dispatch({ a: action });
        },
        pause(source) {
          if (source === 'escape') togglePause();
          else {
            dispatch({ a: action, start: true });
            if (pauseRequested) togglePause();
            pauseRequested = false;
          }
        },
        resume() {
          game.setPaused(false);
          game.menuResume();
          paused = false;
          dispatch({ a: action, start: false });
        },
        blur: () => dispatch({}, true),
        setVolume(volume, mute) {
          for (const callback of settings) callback({ ...settingsDefaults, volume, mute });
        },
        dispose() {
          game.dispose();
          if (fault !== 'leak') shim.dispose();
        },
        close() {
          game.dispose();
          shim.dispose();
        },
        save: {
          restore(saved) {
            try {
              game.restore({ saveSchemaVersion: saved.format, data: saved.bytes });
              return true;
            } catch {
              return false;
            }
          },
          capture() {
            const captured = game.capture();
            return { format: captured.saveSchemaVersion, bytes: captured.data, slot: sample.slot };
          },
          async reopen(saved): Promise<ShimSaveSample> {
            const fresh = await unitFixture(flavor).open();
            try {
              await fresh.save!.restore(saved);
              await fresh.releaseStartup();
              await fresh.advance(1);
              return await fresh.save!.capture();
            } finally {
              await fresh.close();
            }
          },
        },
        stage: { rejectInvalidInput: () => rejectInvalidInput(flavor, fault === 'bad-pin') },
      };
    },
  };
}
