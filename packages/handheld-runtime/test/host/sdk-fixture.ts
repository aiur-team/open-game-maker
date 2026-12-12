import { boot } from '../../../sdk/src/core/boot.js';
import type { MiniCanvas } from '../../../sdk/src/mini/shim.js';
import { createCounterGame } from '../../../sdk/src/test/fixtures/counter-game.js';

const root = globalThis as typeof globalThis & { canvas: MiniCanvas; render_game_to_text?: () => string };
const { metrics, module } = createCounterGame();

void boot(module).then((runtime) => {
  const context = root.canvas.getContext('2d');
  const worker = runtime.host.worker;
  worker?.start('fixture-worker.mjs');
  worker?.postMessage(new Map([['value', 21]]));
  let workerAnswer: unknown;
  runtime.onFrame(() => {
    if (workerAnswer === undefined) workerAnswer = worker?.takeMessage()?.data;
    context.fillStyle = '#193246';
    context.fillRect(0, 0, 320, 240);
    context.fillStyle = '#e7b34a';
    context.fillRect(16, 16, 8 + runtime.instance.serialize().data.counter, 10);
  });
  root.render_game_to_text = () =>
    JSON.stringify({
      state: {
        counter: runtime.instance.serialize().data.counter,
        settings: metrics.lastSettings?.volume,
        viewport: metrics.lastViewport?.w,
        restored: metrics.restoreCalls.length,
        capabilities: [...runtime.host.capabilities],
        nativeHidden: !Reflect.has(globalThis, 'ogm'),
        workerAnswer,
      },
    });
});
