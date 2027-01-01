import { boot } from '../../../../packages/sdk/src/core';
import { createLines, type Line } from '../../../../packages/sdk/src/lines';
import { createCounterGame } from '../../../../packages/sdk/src/test/fixtures/counter-game';
import type { GameModule } from '@ogm/contracts';
import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';

/*
 * An SDK game that shows its texts one after the other: a tap shows the next. Which texts is up to the spec
 * (`__texts`), so people who talk and a puzzle's hints run on the same few lines of code. So is what stands in the game
 * and has some of them (`__things`): somebody, or a sign.
 */
type Design = Partial<DesignDoc>;
type Thing = { id: string; name: string; x: number; lines: string[] };
const { __texts: own, __things: things } = window as unknown as { __texts: Line[]; __things: Thing[] };
const lines = createLines(own);
let at = 0;
/** What the editor wants to see. The story stays where it is. */
let looked: string | undefined;

const box = document.createElement('p');
box.id = 'said';
box.style.cssText =
  'position:absolute;left:8%;top:40%;margin:0;padding:12px;background:#222;color:#fff;font:20px serif';
document.getElementById('canvas')!.append(box);
const draw = () => void (box.textContent = lines.say(looked ?? own[at]!.id, { name: 'Kim', count: 3 }));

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
      showLine(id: string) {
        if (!own.some((line) => line.id === id)) return { ok: false as const, reason: 'No such line' };
        looked = id;
        draw();
        return { ok: true as const };
      },
      pick: (x: number) =>
        things
          .filter((thing) => Math.abs(thing.x - x) < 0.1)
          .map(({ id, name, lines }) => ({ id, kind: 'entity' as const, prefab: id, name, lines })),
      worldToScreen: (id: string) => {
        const thing = things.find((other) => other.id === id);
        return thing ? { x: thing.x, y: 0.5 } : null;
      },
      liveEdit: {
        setMode(mode: string) {
          if (mode === 'play') looked = undefined;
          draw();
        },
        applyScene() {},
      },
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
