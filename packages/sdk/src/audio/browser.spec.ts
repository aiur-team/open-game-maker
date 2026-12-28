import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

const alignment = JSON.parse(readFileSync(new URL('./fixture/hello.alignment.json', import.meta.url), 'utf8')) as {
  duration_ms: number;
  alignment: { end_ms: number }[];
};

test('unlocks after a pointerup gesture', async ({ page }) => {
  await page.goto('/audio/');
  await page.getByRole('button', { name: 'Unlock audio' }).click();
  await expect.poll(() => page.evaluate(() => window.__audio.status())).toBe('on');
});

test('renders the sine cue at its source peak and RMS levels', async ({ page }) => {
  await page.goto('/audio/');
  const metrics = await page.evaluate(() => window.__audio.renderCue('sine'));
  expect(metrics.peakDb).toBeGreaterThan(-4);
  expect(metrics.peakDb).toBeLessThan(-2);
  expect(metrics.rmsDb - metrics.peakDb).toBeCloseTo(-3.01, 1);
});

test('loads the optional Tone chunk only when song is called', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto('/audio/');
  const chunksBeforeSong = requests.filter((url) => url.includes('/chunks/'));

  await page.evaluate(async () => {
    const song = await fetch('/audio/song.example.json').then((response) => response.json());
    const handle = await window.__audio.song(song);
    handle.stop();
  });

  expect(requests.filter((url) => url.includes('/chunks/')).length).toBeGreaterThan(chunksBeforeSong.length);
});

test('plays SpokenText through the unlocked voice bus', async ({ page }) => {
  await page.goto('/audio/');
  await page.getByRole('button', { name: 'Unlock audio' }).click();
  await expect.poll(() => page.evaluate(() => window.__audio.status())).toBe('on');
  const { sentences, audioMs } = await page.evaluate(() => window.__playNarration());
  expect(sentences).toEqual(['hello there little fox.']);
  // Measured on the AudioContext clock from the first sentence: a loaded host stretches wall time, not the audio.
  expect(audioMs).toBeGreaterThanOrEqual(alignment.alignment.at(-1)!.end_ms - 50);
  expect(audioMs).toBeLessThanOrEqual(alignment.duration_ms + 500);
});

for (const kind of ['pcm', 'media', 'worklet'] as const) {
  test(`imported ${kind} scales, suspends, resumes, and releases its sound`, async ({ page }) => {
    await page.goto(`/audio/imported.html?kind=${kind}`);
    await page.getByRole('button', { name: 'Start imported audio' }).click();
    const rms = () => page.evaluate(() => window.__imported.rms());
    const metrics = () => page.evaluate(() => window.__imported.metrics());
    await expect.poll(rms).toBeGreaterThan(0.04);
    const baseline = await rms();

    await page.evaluate(() => window.__imported.settings(false, 0.5));
    await expect.poll(async () => (await rms()) / baseline).toBeCloseTo(0.5, 1);
    await page.evaluate(() => window.__imported.settings(true, 0.5));
    await expect.poll(rms).toBeLessThan(0.001);
    await page.evaluate(() => window.__imported.settings(false, 1));
    await expect.poll(rms).toBeGreaterThan(baseline * 0.8);

    await page.evaluate(() => window.__imported.pause(true));
    expect(await metrics()).toMatchObject({ sources: 0, producerActive: false });
    await expect.poll(rms).toBeLessThan(0.001);
    await page.evaluate(() => window.__imported.pause(false));
    await expect.poll(rms).toBeGreaterThan(baseline * 0.8);

    await page.evaluate(() => window.__imported.hidden(true));
    expect(await metrics()).toMatchObject({ sources: 0, producerActive: false });
    await expect.poll(rms).toBeLessThan(0.001);
    await page.evaluate(() => window.__imported.hidden(false));
    await expect.poll(rms).toBeGreaterThan(baseline * 0.8);

    await page.evaluate(() => window.__imported.exit());
    expect(await metrics()).toMatchObject({ sources: 0, producerActive: false });
    await expect.poll(rms).toBeLessThan(0.001);
  });
}

test('a streamed track renders like the whole track at its seams, resampled 44.1 to 48 kHz', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/audio/');
  const { first, seams, later, peak } = await page.evaluate(() => window.__streamSeams());
  // A piece decoded on its own differs from the whole decode by a fraction of a sample; a seam or a drift adds to that.
  // The stream plays the track at all: the first piece is the whole decode, and the track is not silence.
  expect(peak).toBeGreaterThan(0.1);
  expect(first).toBeLessThan(peak * 0.01);
  const bound = Math.max(first * 2, peak * 0.01);
  expect(
    seams.every((seam) => seam <= bound),
    JSON.stringify({ first, seams, later, peak }),
  ).toBe(true);
  expect(later).toBeLessThanOrEqual(bound);
});
