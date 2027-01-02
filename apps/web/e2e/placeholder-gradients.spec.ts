import { expect, test, type Page } from '@playwright/test';
import { installAuthRoutes } from './fixtures/auth-routes';
import { gamesResources } from './fixtures/energy';
import { mockGamesRoutes } from './fixtures/games-routes';

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });

const STYLES = [
  'glow',
  'silk',
  'dawn',
  'aurora',
  'halo',
  'beams',
  'horizon',
  'bokeh',
  'nebula',
  'dunes',
  'mesh',
  'eclipse',
];
const MAX_STEP = 4.5;
const CARD = { width: 200, height: 34, bar: 24 };
type Bar = {
  name: string;
  card: string;
  still: string;
  before?: string;
  after?: string;
  swatch: string;
};

const progress = (tone: string): Bar => ({
  name: tone,
  card: 'ogm-work-card',
  still: 'ogm-work-card-media',
  before: `<span class="ogm-glass-progress ogm-progress-${tone}" style="opacity:0"></span>`,
  swatch: `<span class="ogm-glass-progress ogm-progress-${tone}" style="height:100%;border-radius:0"><span style="width:100%"></span></span>`,
});
const timeline = (tone: string): Bar => ({
  name: `timeline ${tone}`,
  card: 'ogm-work-card',
  still: 'ogm-work-card-media',
  after: `<span class="ogm-glass-timeline-track" style="display:none"><span class="ogm-glass-timeline-span" data-tone="${tone}"></span></span>`,
  swatch: `<span class="ogm-glass-timeline-span" data-tone="${tone}" style="position:absolute;inset:0;height:auto;border-radius:0"><i style="position:absolute;inset:0;background:var(--ogm-timeline-color)"></i></span>`,
});

/** Paints every gradient in one style, both ways round, beside a swatch of the bar it belongs to, and reads the pixels back. */
async function hueGaps(page: Page, bars: Bar[], style: string) {
  await page.evaluate(
    ({ bars, CARD, style }) => {
      /* On grey, which has no hue of its own. */
      const cell = (bar: Bar, column: number, row: number) => `
        <div style="position:absolute;left:${column * (CARD.width + CARD.bar)}px;top:${row * CARD.height}px;width:${CARD.width + CARD.bar}px;height:${CARD.height}px">
          <div class="${bar.card}" style="position:absolute;inset:0 ${CARD.bar}px 0 0;min-height:0;padding:0;border:0;border-radius:0;background:#777">
            <span class="${bar.still}" data-style="${style}" data-fallback="${row % 12}" ${row < 12 ? '' : 'data-turned'}></span>${bar.before ?? ''}
          </div>${bar.after ?? ''}
          <div style="position:absolute;inset:0 0 0 ${CARD.width}px;overflow:hidden">${bar.swatch}</div>
        </div>`;
      document.querySelector('#gradients')?.remove();
      const sheet = document.createElement('div');
      sheet.id = 'gradients';
      sheet.className = 'ogm-board';
      sheet.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;display:block';
      sheet.innerHTML = bars.flatMap((bar, x) => Array.from({ length: 24 }, (_, y) => cell(bar, x, y))).join('');
      document.body.append(sheet);
    },
    { bars, CARD, style },
  );
  const shot = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ({ shot, bars, CARD, style }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const linear = (value: number) => (value <= 10.31 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4);
      /* OKLab hue, for the pixels with enough light and colour to have one. */
      const hues = (x: number, y: number, width: number, height: number) => {
        const { data } = context.getImageData(x, y, width, height);
        const found: number[] = [];
        for (let at = 0; at < data.length; at += 4) {
          const [r, g, b] = [linear(data[at]!), linear(data[at + 1]!), linear(data[at + 2]!)] as const;
          const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
          const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
          const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
          const light = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
          const a2 = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
          const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
          if (light > 0.2 && Math.hypot(a2, b2) > 0.04) found.push((Math.atan2(b2, a2) * 180) / Math.PI);
        }
        return found;
      };
      const apart = (one: number, other: number) => Math.abs(((one - other + 540) % 360) - 180);
      return bars.flatMap((bar, column) =>
        Array.from({ length: 24 }, (_, row) => {
          const x = column * (CARD.width + CARD.bar);
          const y = row * CARD.height;
          const own = hues(x + CARD.width + 1, y + 4, CARD.bar - 2, CARD.height - 8);
          const swatch = [Math.min(...own), Math.max(...own)];
          const gaps = hues(x, y + 1, CARD.width - 1, CARD.height - 2)
            .map((hue) => Math.min(...swatch.map((edge) => apart(hue, edge))))
            .sort((one, other) => one - other);
          /* The largest step from one pixel to the next, as a share of full brightness. */
          const { data } = context.getImageData(x, y + 1, CARD.width - 1, CARD.height - 2);
          let step = 0;
          for (let at = 0; at < data.length; at += 1) {
            const across = (at / 4) % (CARD.width - 1) >= 1 ? at - 4 : at;
            const up = at - 4 * (CARD.width - 1);
            step = Math.max(step, Math.abs(data[at]! - data[across]!), up < 0 ? 0 : Math.abs(data[at]! - data[up]!));
          }
          return {
            step: Math.round((step / 255) * 1000) / 10,
            gradient: `${bar.name} ${style} #${row % 12}${row < 12 ? '' : ' turned'}`,
            pixels: gaps.length,
            bar: own.length,
            /* The closest hue, past the few pixels where two lights cross. */
            gap: Math.round(gaps[Math.floor(gaps.length * 0.05)] ?? 0),
          };
        }),
      );
    },
    { shot, bars, CARD, style },
  );
}

for (const theme of ['dark', 'light', 'prism']) {
  test(`a placeholder never shares its task's bar colour, ${theme}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'this case sets its own viewport');
    test.slow();
    await page.addInitScript((value) => localStorage.setItem('ogm.theme', value), theme);
    await installAuthRoutes(page, { signedIn: true });
    await mockGamesRoutes(page);
    await page.route('**/api/v1/games', (route) => route.fulfill({ json: { games: [] } }));
    await page.route('**/api/v1/jobs?*', (route) => route.fulfill({ json: { jobs: [] } }));
    await page.route('**/api/v1/energy/resources', (route) => route.fulfill({ json: gamesResources }));

    async function expectApart(bars: Bar[], smooth = true) {
      const measured = [];
      for (const style of STYLES) measured.push(...(await hueGaps(page, bars, style)));
      expect(measured).toHaveLength(bars.length * 24 * STYLES.length);
      /* Every cell was painted: an unstyled one would have no hue, and no clash either. */
      expect(measured.filter(({ pixels, bar }) => pixels < 40 || bar < 100)).toEqual([]);
      testInfo.annotations.push({
        type: 'closest hue',
        description: `${Math.min(...measured.map(({ gap }) => gap))}°`,
      });
      expect(measured.filter(({ gap }) => gap < 30)).toEqual([]);
      /* The creator on #3744: "too sharp, should be smooth transitions between colors, darks, and lights". */
      testInfo.annotations.push({ type: 'largest step', description: `${Math.max(...measured.map((m) => m.step))}%` });
      if (smooth) expect(measured.filter(({ step }) => step > MAX_STEP)).toEqual([]);
    }

    await page.goto('/all/activity');
    await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
    await expectApart(['work', 'you', 'done', 'minerals', 'gas'].map(progress));
    await expectApart(['work', 'you', 'done', 'fail'].map(timeline));

    await page.goto('/settings/budget?for=me');
    await expect(page.getByText('Blobs VS Blocks').first()).toBeVisible();
    await expect(page.locator('.used-picture > .wk-img')).not.toHaveCSS('background-image', 'none');
    await expectApart(
      [
        {
          ...progress('minerals'),
          name: 'game share',
          card: 'settings-row wk pic',
          still: 'wk-img wk-ph',
        },
        /* A row there has an edge over its light. */
      ],
      false,
    );
  });
}
