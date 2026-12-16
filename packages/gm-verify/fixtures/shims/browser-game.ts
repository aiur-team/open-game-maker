import type { GameModule } from '@ogm/contracts';
import { z } from 'zod';

import { boot } from '../../../sdk/src/core/boot.js';
import { createShimHostV1 } from '../../../sdk/src/shim-core/host.js';
import { observeFirstFrame } from '../../../sdk/src/shim-core/web/first-frame.js';
import { createCounterGame } from '../../../sdk/src/test/fixtures/counter-game.js';
import { makeDraw } from './draw.js';
import { fixtureGame, loadReport, type Flavor, type Save } from './game.js';

async function main() {
  const flavor: Flavor = new URLSearchParams(location.search).get('fixture') === 'mgba' ? 'mgba' : 'independent';
  const canvas = document.querySelector<HTMLCanvasElement>('canvas');
  if (!canvas) throw new Error('Missing fixture canvas');
  const render = makeDraw(canvas, flavor === 'mgba');
  const audio = new AudioContext();
  const output = audio.createGain();
  output.connect(audio.destination);
  let requestPause = () => {};
  const game = fixtureGame(
    flavor,
    () => requestPause(),
    render,
    (gain) => {
      output.gain.value = gain;
    },
  );
  const counter = createCounterGame();
  const initialSave = Promise.withResolvers<Save | undefined>();
  const designSchema = z.object({});

  const module: GameModule<z.output<typeof designSchema>, ReadonlyArray<number>> = {
    manifest: {
      ...counter.module.manifest,
      id: 'shim-conformance',
      title: 'Shim Conformance',
      inputs: { actions: { a: 'button', start: 'button' } },
    },
    designSchema,
    controls: [],
    async mount(host) {
      requestPause = () => host.requestPause?.();
      return {
        pause: () => game.setPaused(true),
        resume: () => game.setPaused(false),
        dispose: game.dispose,
        applyDesign: () => 'live',
        serialize: game.capture,
        restore(save) {
          game.restore(save);
          initialSave.resolve(save);
        },
        net: {
          spawn() {},
          despawn() {},
          snapshot() {
            return { tick: 0, state: null };
          },
          applySnapshot() {},
          hud() {
            return {};
          },
        },
      };
    },
  };
  const runtime = await boot(module, { build: 'test', headless: true });
  const shim = createShimHostV1<readonly number[]>(runtime, {
    loadReport: () => loadReport,
    startupRestore: { pending: initialSave.promise, timeoutMs: 10000 },
  });
  game.connect(shim);
  const menuResume = () => game.menuResume();
  window.addEventListener('gm-menu-resume', menuResume);
  game.register(() => window.removeEventListener('gm-menu-resume', menuResume));
  if (flavor === 'mgba') game.register(observeFirstFrame(game.drawn));
  const restore = shim.startupRestore;
  game.register(
    runtime.onStep(() => {
      game.advance(1, flavor !== 'mgba');
    }),
  );
  let disposed = false;
  Reflect.set(window, '__ogmConformanceGame', {
    observe: () => ({ ...game.observe(), gain: output.gain.value }),
    readAtStart: game.readAtStart,
    async dispose() {
      if (disposed) return;
      disposed = true;
      shim.dispose();
      runtime.dispose();
      output.disconnect();
      await audio.close();
    },
    async advance(opportunities: number) {
      if (!runtime.clock.paused && !disposed) {
        if (restore?.kind !== 'pending') throw new Error('Missing V1 startup restore barrier');
        await restore.wait();
      }
      runtime.hooks.advanceTime((opportunities * 1000) / 60);
    },
  });
  // GM Verify attaches during the transport startup hold. SDK ready and load.done remain separate.
  Reflect.set(window, '__gmBootReady', true);
}
void main();
