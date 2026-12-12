import { expect, test } from '@playwright/test';
import { env } from 'node:process';

test.setTimeout(120_000);

test('two loaded rigs render palette pixels, crossfade, and swap a hand mesh', async ({ page }) => {
  await page.goto('/pixel-character/?manual=1');
  await expect
    .poll(() =>
      page.evaluate(() => window.__pixelCharacterDemo?.error ?? (window.__pixelCharacterDemo?.ready ? 'ready' : null)),
    )
    .toBe('ready');
  const result = await page.evaluate(() => {
    const demo = window.__pixelCharacterDemo;
    demo.step(0.2);
    const before = demo.sample();
    demo.play('run', 0.4);
    demo.step(0.05);
    const blended = demo.sample();
    demo.step(0.4);
    demo.play('attack', 0.4);
    demo.step(0.05);
    const attack = demo.sample();
    return { before, blended, attack, swap: demo.swap(), stats: demo.stats() };
  });
  expect(result.stats.characters).toBe(2);
  for (const character of result.blended) {
    expect(character.opaque).toBeGreaterThan(100);
    expect(character.soft).toBe(0);
    expect(
      character.colors.every((color) =>
        [
          '#000000',
          '#1a1c2c',
          '#3b5275',
          '#6c8296',
          '#7c302f',
          '#a94f38',
          '#da8054',
          '#aa734f',
          '#e2ad78',
          '#f6d4a2',
          '#ffffff',
        ].includes(color),
      ),
    ).toBe(true);
  }
  expect(Math.abs(result.blended[0]!.arm - result.before[0]!.arm)).toBeLessThan(0.3);
  expect(Math.abs(result.attack[0]!.arm - result.blended[0]!.arm)).toBeLessThan(1);
  expect(result.swap).toEqual({ removed: true, attached: true });
  // Capture Phaser's actual display, not just the source CanvasTexture.
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  const firstFrame = await page.locator('#game canvas').screenshot();
  const visible = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const background = [data[0], data[1], data[2]];
    return [290, 550].map((center) => {
      let pixels = 0;
      for (let y = 0; y < canvas.height; y += 1) {
        for (
          let x = Math.floor(((center - 110) / 840) * canvas.width);
          x < Math.ceil(((center + 110) / 840) * canvas.width);
          x += 1
        ) {
          const offset = (y * canvas.width + x) * 4;
          if (
            data[offset] !== background[0] ||
            data[offset + 1] !== background[1] ||
            data[offset + 2] !== background[2]
          )
            pixels += 1;
        }
      }
      return pixels;
    });
  }, firstFrame.toString('base64'));
  expect(visible[0]).toBeGreaterThan(100);
  expect(visible[1]).toBeGreaterThan(100);
  await page.evaluate(() => window.__pixelCharacterDemo.step(0.3));
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  const nextFrame = await page.locator('#game canvas').screenshot();
  expect(firstFrame.equals(nextFrame)).toBe(false);
});

test('reports frame and memory samples for one, two, and three characters on desktop', async ({ page }, testInfo) => {
  test.skip(env.GM_VERIFY_SOFTWARE_GL === '1', 'software GL is not a desktop performance measurement');
  for (const count of [1, 2, 3]) {
    await page.goto(`/pixel-character/?characters=${count}&full-palette=1`);
    await expect.poll(() => page.evaluate(() => window.__pixelCharacterDemo?.ready)).toBe(true);
    await expect.poll(() => page.locator('#metrics').textContent(), { timeout: 60_000 }).toContain('frameMs');
    const stats = JSON.parse((await page.locator('#metrics').textContent())!) as {
      characters: number;
      fps: number;
      frameMs: number;
      canvasBytes: number;
      heapBytes: number | null;
    };
    expect(stats.characters).toBe(count);
    expect(stats.fps).toBeGreaterThan(0);
    expect(stats.canvasBytes).toBeGreaterThan(0);
    const line = `${count} characters: ${stats.fps.toFixed(1)} fps, ${stats.frameMs.toFixed(1)} ms/frame, ${stats.canvasBytes} canvas bytes, JS heap ${stats.heapBytes ?? 'unavailable'}`;
    testInfo.annotations.push({ type: 'pixel-character-performance', description: line });
    console.log(`[pixel-character] ${line}`);
  }
});
