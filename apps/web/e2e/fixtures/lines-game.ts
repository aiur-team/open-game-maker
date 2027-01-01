import { boot } from '../../../../packages/sdk/src/core';
import { createLines, type Line } from '../../../../packages/sdk/src/lines';
import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';
import type { GameModule } from '@ogm/contracts';
import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';

/*
 * An SDK game that shows its texts one after the other: a tap shows the next. Which texts is up to the spec
 * (`__texts`), so people who talk and a puzzle's hints run on the same few lines of code.
 */
type Design = Partial<DesignDoc>;
const own = (window as unknown as { __texts: Line[] }).__texts;
const lines = createLines(own);
let at = 0;

const box = document.createElement('p');
box.id = 'said';
box.style.cssText =
  'position:absolute;left:8%;top:40%;margin:0;padding:12px;background:#222;color:#fff;font:20px serif';
document.getElementById('canvas')!.append(box);
const draw = () => void (box.textContent = lines.say(own[at]!.id, { name: 'Kim', count: 3 }));

const { module } = createCounterGame();
const manifest = await (await fetch('./manifest.json')).json();
const game: GameModule<Design, never> = {
  ...(module as unknown as GameModule<Design, never>),
  manifest,
  designSchema: DesignDocSchema.partial(),
  controls: manifest.controls,
  async mount(host, design) {
    const use = ({ globals }: Design) => {
      lines.change(globals?.['words.lines']);
      draw();
    };
    use(design);
    const instance = await module.mount(host, { speed: 1, entities: {} });
    return Object.assign(instance, {
      applyDesign(next: Design) {
        use(next);
        return 'live' as const;
      },
      lines: (ids?: readonly string[]) => lines.list(ids, [own[at]!.id]),
      liveEdit: { setMode() {}, applyScene() {} },
    }) as never;
  },
};
await boot(game, { hostOrigin: new URL(document.referrer).origin, build: 'test' });
document.addEventListener('pointerdown', () => {
  at = (at + 1) % own.length;
  draw();
});
// The games host's frame observer reports a real game's first drawn frame; see solo-sdk-game.ts.
window.dispatchEvent(new Event('gm-frame-ready'));
