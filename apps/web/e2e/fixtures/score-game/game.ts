import { boot } from '@gm/sdk/core';
import { createScores } from '@gm/sdk/scores';
import { DesignDocSchema, gameManifestSchema, type GameModule } from '@ogm/contracts/browser';

import manifestJson from './manifest.json';

const manifest = gameManifestSchema.parse(manifestJson);
const game: GameModule<unknown, null> = {
  manifest,
  designSchema: DesignDocSchema.catch({ schemaVersion: 1, globals: {}, entities: {} }),
  controls: [],
  async mount(host) {
    if (host.capabilities.has('host.scores') && typeof host.scores?.submit !== 'function') {
      throw new Error('Published score fixture requires a rebuilt SDK core');
    }
    document.body.dataset.scoreHost = host.capabilities.has('host.scores') ? 'persistent' : 'local';
    const scores = createScores(host, { boards: manifest.scoreboards });
    const value = document.querySelector<HTMLInputElement>('#score-value')!;
    const status = document.querySelector<HTMLOutputElement>('#score-status')!;
    const best = document.querySelector<HTMLOutputElement>('#score-best')!;
    best.value = String((await scores.best('high'))?.value ?? 'none');
    document.querySelector<HTMLButtonElement>('#submit-score')!.onclick = async () => {
      const result = await scores.submit('high', {
        value: Number(value.value),
        run: { durationMs: 2000, difficulty: 'fixture' },
      });
      status.value = result.status;
    };
    document.querySelector<HTMLButtonElement>('#submit-score')!.disabled = false;
    return {
      pause() {},
      resume() {},
      dispose() {},
      applyDesign: () => 'live',
      serialize: () => ({ saveSchemaVersion: 1, data: null }),
      restore() {},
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

await boot(game);
window.dispatchEvent(new Event('gm-frame-ready'));
