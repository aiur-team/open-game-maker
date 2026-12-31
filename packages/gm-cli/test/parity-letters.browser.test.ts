import { readFileSync } from 'node:fs';
import { launch } from '@ogm/gm-verify';
import { expect, it } from 'vitest';
import { SAME_LETTERS } from '../src/look/parity-app-score.js';
import { compareParts } from '../src/look/parity-parts.js';
import { image } from '../src/look/score.js';

const font = readFileSync(new URL('../../../apps/web/design-parity/fonts/Nunito.ttf', import.meta.url)).toString(
  'base64',
);
const BLUE = '#74c8ed';
/** The "Working" pill of the editor's review steps: on the page as in its design, or in a layer of its own as in the app. */
const pill = ({ layer = false, fill = BLUE, down = 0 } = {}) => `<!doctype html><style>
@font-face{font-family:Nunito;src:url(data:font/ttf;base64,${font});font-weight:200 1000}
body{margin:0;background:#1e1b28}div{position:absolute;left:24px;top:${20 + down}px;${layer ? 'will-change:transform' : ''}}
span{display:flex;align-items:center;height:24px;padding:0 10px;border-radius:12px;background:${fill};color:#1d1b16;
font:800 12px/1 Nunito}</style><div><span>Working</span></div>`;

it('compares the letters of a pill alike, and still sees another shade or one pixel', async () => {
  const browser = await launch(true, true, true, SAME_LETTERS);
  try {
    const page = await browser.newPage({ viewport: { width: 120, height: 64 }, deviceScaleFactor: 1 });
    const draw = async (html: string) => {
      await page.setContent(html);
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      const { x, y, width, height } = (await page.locator('span').boundingBox())!;
      return { image: await image(await page.screenshot()), box: { x, y, w: width, h: height } };
    };
    const design = await draw(pill());
    const compare = async (html: string) => {
      const app = await draw(html);
      return compareParts({ state: design.box }, { state: app.box }, design.image, app.image).state!;
    };
    const measured = {
      same: await compare(pill({ layer: true })),
      shade: await compare(pill({ layer: true, fill: '#6ec2e7' })),
      moved: await compare(pill({ layer: true, down: 1 })),
    };
    expect(measured.same.pass).toBe(true);
    expect(measured.same.image!.meanColour).toBeLessThan(0.1);
    /* Six of 255 levels darker, then one pixel lower: both are over the limits of the picture. */
    expect(measured.shade.image).toMatchObject({ pass: false });
    expect(measured.moved).toMatchObject({ pass: false, delta: { y: 1 }, image: { pass: false } });
  } finally {
    await browser.close();
  }
});
