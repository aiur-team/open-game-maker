import { expect, test } from '@playwright/test';
import type {} from '@gm/sdk/test';

test('boots, advances deterministically, and renders a non-blank frame', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  /* Without this list a song that the maker picked has no file to play. */
  const list = page.waitForRequest('**/assets/manifest.json');
  await page.goto('/?build=test');
  await list;
  await page.waitForFunction(() => window.__ready === true, undefined, { timeout: 60_000 });
  await page.evaluate(() => window.advanceTime?.(1_000));

  const text = await page.evaluate(() => window.render_game_to_text?.());
  expect(JSON.parse(text ?? '{}')).toMatchObject({ tick: 60, coords: expect.stringContaining('3d world') });
  await page.evaluate(() => window.__frame?.(0.5));
  const rewound = await page.evaluate(() => window.render_game_to_text?.());
  expect(JSON.parse(rewound ?? '{}')).toMatchObject({ tick: 30 });

  const rendered = await page.evaluate(() => {
    const source = document.querySelector<HTMLCanvasElement>('#game');
    if (!source) return { variance: 0, backend: '' };
    const copy = document.createElement('canvas');
    copy.width = 64;
    copy.height = 64;
    const context = copy.getContext('2d');
    context?.drawImage(source, 0, 0, 64, 64);
    const pixels = context?.getImageData(0, 0, 64, 64).data ?? new Uint8ClampedArray();
    let sum = 0;
    let sumSquares = 0;
    for (const value of pixels) {
      sum += value;
      sumSquares += value * value;
    }
    const count = Math.max(1, pixels.length);
    const mean = sum / count;
    return { variance: sumSquares / count - mean * mean, backend: window.__gm?.renderInfo().backend ?? '' };
  });

  expect(rendered.variance).toBeGreaterThan(0);
  const launchArgs = testInfo.project.use.launchOptions?.args ?? [];
  const expectedBackend = launchArgs.includes('--use-angle=swiftshader') ? /SwiftShader/i : /ANGLE/i;
  expect(rendered.backend).toMatch(expectedBackend);
  expect(errors).toEqual([]);
  console.log(`Renderer backend: ${rendered.backend}`);
  testInfo.annotations.push({ type: 'renderer', description: rendered.backend });
});

/* How much of the height the room takes: its greys are on the picture from the first row to the last. */
test('comes close to the room on a phone held sideways, and again after a turn', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?build=test');
  await page.waitForFunction(() => window.__ready === true, undefined, { timeout: 60_000 });
  const part = () =>
    page.evaluate(() => {
      window.advanceTime?.(100);
      const source = document.querySelector<HTMLCanvasElement>('#game')!;
      const copy = new OffscreenCanvas(source.width, source.height).getContext('2d')!;
      copy.drawImage(source, 0, 0);
      const { data, width, height } = copy.getImageData(0, 0, source.width, source.height);
      const isGround = (at: number) => [0, 1, 2].every((one) => Math.abs(data[at + one]! - data[one]!) < 4);
      const rows = Array.from({ length: height }, (_, y) => y).filter((y) =>
        Array.from({ length: width }, (_, x) => (y * width + x) * 4).some((at) => !isGround(at)),
      );
      return (rows.at(-1)! - rows[0]! + 1) / height;
    });
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(part).toBeGreaterThan(0.85);
});
