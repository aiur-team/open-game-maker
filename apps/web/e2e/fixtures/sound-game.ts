import { boot } from '../../../../packages/sdk/src/core';
import { createAudio } from '../../../../packages/sdk/src/audio';
import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';
import type { GameModule } from '@ogm/contracts';
import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';

/*
 * An SDK game with a song for its floors and one for its boss, for the Sound category's specs. It plays them by the
 * picks of the creator, and says for which place (`slot`). Its build has one song: for any other pick it plays that one.
 */
type Design = Partial<DesignDoc>;
type Pick = { id: string };
const SHIPPED = 'dark-whispers';
const places = { floors: 'music.floors', boss: 'music.boss' };
let place: keyof typeof places = 'floors';
let globals: Record<string, unknown> = {};
let musicVolume: number | undefined;

const audio = createAudio({
  rng: () => 0.5,
  loader: { audio: async () => new AudioBuffer({ length: 8_000, sampleRate: 8_000 }) },
});
function play() {
  const control = places[place];
  const shipped = game.controls!.find(({ id }) => id === control)!.default;
  const value = (control in globals ? globals[control] : shipped) as Pick | Pick[] | null | undefined;
  const pick = (Array.isArray(value) ? value[0] : value)?.id;
  if (!pick) return audio.music(null);
  const missing = !pick.includes(SHIPPED);
  audio.music(SHIPPED, { vol: 0.5, loop: [0, 1], slot: { control, pick, missing } });
}

const { module } = createCounterGame();
const manifest = await (await fetch('./manifest.json')).json();
const game: GameModule<Design, never> = {
  ...(module as unknown as GameModule<Design, never>),
  manifest,
  designSchema: DesignDocSchema.partial(),
  controls: manifest.controls,
  async mount(host) {
    const instance = await module.mount(host, { speed: 1, entities: {} });
    host.settings.onChange((settings) => {
      musicVolume = settings.musicVolume;
      audio.applySettings(settings);
    });
    return Object.assign(instance, {
      applyDesign(design: Design) {
        globals = design.globals ?? {};
        play();
        return 'live' as const;
      },
      liveEdit: { setMode() {}, applyScene() {} },
    }) as never;
  },
};
await boot(game, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
play();
Object.assign(window, {
  __soundGame: {
    enter(next: keyof typeof places) {
      place = next;
      play();
    },
    musicVolume: () => musicVolume,
  },
});
// The games host's frame observer reports a real game's first drawn frame; see solo-sdk-game.ts.
window.dispatchEvent(new Event('gm-frame-ready'));
