import { boot } from '../../../sdk/src/core/boot.js';
import type { MiniCanvas } from '../../../sdk/src/mini/shim.js';
import { createScores, type ScoreboardDef } from '../../../sdk/src/scores.js';
import { createCounterGame } from '../../../sdk/src/test/fixtures/counter-game.js';

const root = globalThis as typeof globalThis & { canvas: MiniCanvas; render_game_to_text?: () => string };
const { module } = createCounterGame();
const mount = module.mount;
const boards: ScoreboardDef[] = [{ key: 'high', title: 'High score', order: 'desc', unit: 'points' }];
let state: unknown;

module.mount = async (host, design, save) => {
  const scores = createScores(host, { boards });
  const first = await scores.submit('high', { value: 27 });
  const second = await scores.submit('high', { value: 31 });
  const [best, top] = await Promise.all([scores.best('high', 'mine'), scores.top('high', { limit: 2 })]);
  state = { first, second, best, top };
  return mount(host, design, save);
};

void boot(module).then(() => {
  root.canvas.getContext('2d').fillRect(0, 0, 320, 240);
  root.render_game_to_text = () => JSON.stringify({ state });
});
