import { expect, test, type Page } from '@playwright/test';

import { serveSite, withPage } from './serve-site.js';

let site: Awaited<ReturnType<typeof serveSite>>;
test.beforeAll(async () => {
  site = await serveSite();
});
test.afterAll(() => site.close());
/* It compares a dozen drawn frames, and drawing without a GPU is slow. */
test.describe.configure({ timeout: 180_000 });

/** Hold the belt at a time, so that a slow machine cannot change what a frame shows. */
const hold = (page: Page, ms: number) =>
  page.evaluate((time) => {
    for (const animation of document.querySelector('.ow-belt')!.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = time;
    }
  }, ms);

/** Where the belt's dots are in the picture that the browser really drew, in CSS pixels within one dot's period. */
async function dots(page: Page, period: number): Promise<number> {
  const belt = (await page.locator('.ow-belt').boundingBox())!;
  const picture = await page.screenshot({
    animations: 'allow',
    clip: { x: 0, y: belt.y + belt.height - period * 0.7, width: period * 8, height: period * 0.4 },
  });
  return page.evaluate(
    async ([source, dot]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${source}`;
      await image.decode();
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      /* The phase of the wave whose length is one dot: finer than a pixel, and the same for every dot at once. */
      let re = 0;
      let im = 0;
      for (let i = 0; i < data.length; i += 4) {
        const angle = (2 * Math.PI * 8 * ((i / 4) % image.width)) / image.width;
        re += data[i]! * Math.cos(angle);
        im += data[i]! * Math.sin(angle);
      }
      return (Math.atan2(im, re) / (2 * Math.PI)) * dot;
    },
    [picture.toString('base64'), period] as const,
  );
}

for (const engine of ['chromium', 'webkit'] as const) {
  for (const [width, height, deviceScaleFactor] of [
    [1440, 900, 1],
    [390, 844, 3],
    [320, 568, 2],
  ] as const) {
    test(`the belt runs evenly with its characters and labels, in ${engine} at ${width}x${height}`, () =>
      withPage(engine, { viewport: { width, height }, deviceScaleFactor }, async (page) => {
        await page.goto(site.origin, { waitUntil: 'load' });
        /* Without a GPU each picture of the whole page takes seconds; the belt needs only its own section. */
        await page.addStyleTag({ content: '.ow-field, .ow-sec + .ow-sec { display: none; }' });
        await page.locator('.ow-belt').scrollIntoViewIfNeeded();
        const row = await page.locator('.ow-belt .row').evaluate((element: HTMLElement) => ({
          set: element.offsetWidth / 2,
          ms: Number(element.getAnimations()[0]!.effect!.getTiming().duration),
          dot: parseFloat(getComputedStyle(element, '::after').backgroundSize),
          clocks: element.closest('.ow-belt')!.getAnimations({ subtree: true }).length,
        }));
        expect(row.clocks).toBe(1);
        /* The end of the loop looks like its start only if a set holds whole dots. */
        expect(row.set % row.dot).toBe(0);
        const speed = row.set / row.ms;

        /* Drawn dots: steps of 1/120 s and 1/60 s, also over the seam, within a tenth of a CSS pixel. */
        for (const start of [1000, row.ms - 25]) {
          let last: number | undefined;
          for (const [step, ms] of [0, 1000 / 120, 1000 / 60, 1000 / 60, 1000 / 60, 1000 / 60].entries()) {
            const at = start + [0, 1, 3, 5, 7, 9][step]! * (1000 / 120);
            await hold(page, at);
            const now = await dots(page, row.dot);
            if (last !== undefined) {
              const moved = (((last - now) % row.dot) + row.dot) % row.dot;
              expect(Math.abs(moved - speed * ms), `at ${at.toFixed(0)} ms`).toBeLessThan(0.1);
            }
            last = now;
          }
        }

        /* Characters move with the dots, and every label stays where it is above its character. */
        const places = () =>
          page.evaluate(() => {
            const belt = document.querySelector('.ow-belt')!.getBoundingClientRect();
            return [...document.querySelectorAll('.ow-belt li')].map((item) => {
              const picture = item.querySelector('img')!.getBoundingClientRect();
              const label = item.querySelector('b')?.getBoundingClientRect();
              return {
                x: picture.x + picture.width / 2,
                label: label && {
                  offset: label.x + label.width / 2 - picture.x - picture.width / 2,
                  gap: picture.top - label.bottom,
                  left: label.left,
                  right: label.right,
                  top: label.top - belt.top,
                },
              };
            });
          });
        await hold(page, 0);
        const first = await places();
        expect(first).toHaveLength(32);
        for (const ms of [8, 1000, row.ms / 3, row.ms - 0.001]) {
          await hold(page, ms);
          for (const [index, place] of (await places()).entries()) {
            expect(Math.abs(place.x - (first[index]!.x - speed * ms))).toBeLessThan(0.05);
            if (!place.label) continue;
            expect(Math.abs(place.label.offset)).toBeLessThan(0.6);
            expect(place.label.gap).toBeCloseTo(first[index]!.label!.gap, 1);
            expect(place.label.top).toBeGreaterThanOrEqual(0);
          }
        }
        /* At the seam the second set stands exactly where the first one started. */
        for (const [index, place] of (await places()).slice(16).entries())
          expect(Math.abs(place.x - first[index]!.x)).toBeLessThan(0.05);
        const labels = first.flatMap(({ label }) => label ?? []);
        expect(labels).toHaveLength(12);
        for (const [index, label] of labels.slice(1).entries())
          expect(label.left - labels[index]!.right).toBeGreaterThan(8);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }));
  }

  test(`the belt keeps its place in time after scrolling away and back, in ${engine}`, () =>
    withPage(engine, { viewport: { width: 390, height: 844 } }, async (page) => {
      await page.goto(site.origin, { waitUntil: 'load' });
      const state = () =>
        page.locator('.ow-belt .row').evaluate(async (element: HTMLElement) => {
          /* Inside a frame the clock and the position are of the same moment; between two WebKit's clock runs ahead. */
          await new Promise(requestAnimationFrame);
          const [animation] = element.getAnimations();
          const { duration } = animation!.effect!.getComputedTiming();
          const ran = Number(animation!.currentTime) % Number(duration);
          const x = new DOMMatrix(getComputedStyle(element).transform).e;
          return { start: animation!.startTime, off: x + (ran / Number(duration)) * (element.offsetWidth / 2) };
        });
      await expect.poll(async () => (await state()).start).not.toBeNull();
      const before = await state();
      await page.locator('#invite').scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await page.locator('#top h1').scrollIntoViewIfNeeded();
      const after = await state();
      expect(after.start).toBe(before.start);
      expect(Math.abs(after.off)).toBeLessThan(0.1);
    }));

  test(`the stages stand still in their row when motion is reduced, in ${engine}`, () =>
    withPage(engine, { viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' }, async (page) => {
      await page.goto(site.origin, { waitUntil: 'load' });
      await expect(page.locator('.ow-belt b').first()).toBeHidden();
      const stages = page.locator('.ow-stages li span');
      await expect(stages).toHaveText(['Idea', 'Mocks', 'Prototype', 'Review', 'Build', 'Publish']);
      for (const stage of await stages.all()) {
        const box = (await stage.boundingBox())!;
        expect(box.width).toBeGreaterThan(20);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    }));
}
