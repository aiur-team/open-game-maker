import { boot } from '/home/user/wt/games-3805/games/house-of-loki/node_modules/@gm/sdk/dist/core/index.js';
import { createSramStore } from '/home/user/wt/games-3805/games/house-of-loki/node_modules/@gm/sdk/dist/shim-mgba/index.js';
import { createModule } from '/home/user/wt/games-3805/games/house-of-loki/src/game.ts';
import { readTuning, applyTuning } from '/home/user/wt/games-3805/games/house-of-loki/src/tuning.ts';
const pick = (t: any) => ({ startFloor: t.startFloor, godMode: t.godMode, difficulty: t.difficulty });
const declared: any = await (await fetch('./manifest.json')).json();
const sram = createSramStore();
let disk: any = applyTuning(null, readTuning(null));
const game = { runs: 1, run: pick(readTuning(null)) };
sram.attach({
  write: (b: any) => (disk = b.slice()),
  flush: () => disk,
  reload: () => Object.assign(game, { runs: game.runs + 1, run: pick(readTuning(disk)) }),
});
sram.started();
let isEditing = () => false;
const mod: any = createModule({
  sram,
  setPaused() {},
  setSettings() {},
  setSpeed() {},
  isEditing: () => isEditing(),
} as any);
mod.manifest = { ...mod.manifest, editorCategories: declared.editorCategories, editorPanels: declared.editorPanels };
const runtime: any = await boot(mod, { hostOrigin: new URL(document.referrer).origin, build: 'test' } as any);
isEditing = () => runtime.mode === 'edit';
mod.syncMode();
Object.assign(window, { __tunedGame: () => ({ ...game, mode: runtime.mode }) });
window.dispatchEvent(new Event('gm-frame-ready'));
