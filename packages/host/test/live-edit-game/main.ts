import { boot } from '../../../sdk/src/core/boot.js';
import { createCounterGame } from '../../../sdk/src/test/fixtures/counter-game.js';

const { module } = createCounterGame();
module.manifest = { ...module.manifest, capabilities: ['live-edit'] };
const state = { id: crypto.randomUUID(), ticks: 0, renders: 0, pauses: 0, scene: '', entity: '', tile: '' };
const mount = module.mount;
module.mount = async (...args) => {
  const instance = await mount(...args);
  const pause = instance.pause;
  instance.pause = () => {
    state.pauses += 1;
    pause();
  };
  instance.liveEdit = {
    setMode() {},
    applyScene(doc) {
      state.scene = doc.scene;
      state.entity = JSON.stringify(doc.objects.goblin);
      state.tile = JSON.stringify(doc.layers.ground?.tiles?.['2,3']);
    },
  };
  return instance;
};

const runtime = await boot(module, { hostOrigin: 'http://127.0.0.1:4173' });
const canvas = document.createElement('canvas');
document.body.append(canvas);
const context = canvas.getContext('2d');
runtime.onStep(() => {
  state.ticks += 1;
});
runtime.onFrame(() => {
  state.renders += 1;
  context?.fillRect(0, 0, 1, 1);
});
Object.assign(window, { __liveEditFixture: state });
