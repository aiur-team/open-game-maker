import { expect, test, type Page } from '@playwright/test';
import { ENTRY_AUDIO } from '../../src/entry-audio';

type ProbeWindow = Window & {
  __gains: GainNode[];
  __muted: (this: HTMLMediaElement) => boolean;
  __volume: (this: HTMLMediaElement) => number;
  __element: HTMLAudioElement;
  __webAudio: HTMLAudioElement;
};

test('gates native Web Audio and media until a parent releases them', async ({ page }) => {
  await page.goto('about:blank');
  await page.evaluate(() => {
    const original = AudioContext.prototype.createGain;
    (window as unknown as ProbeWindow).__gains = [];
    AudioContext.prototype.createGain = function () {
      const gain = original.call(this);
      (window as unknown as ProbeWindow).__gains.push(gain);
      return gain;
    };
    (window as unknown as ProbeWindow).__muted = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      'muted',
    )!.get;
    (window as unknown as ProbeWindow).__volume = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      'volume',
    )!.get;
  });
  await page.addScriptTag({ content: ENTRY_AUDIO });
  const before = await page.evaluate(() => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const result = oscillator.connect(context.destination);
    const element = document.createElement('audio');
    element.volume = 0.8;
    element.muted = false;
    document.body.append(element);
    (window as unknown as ProbeWindow).__element = element;
    const detached = new Audio();
    detached.autoplay = true;
    (window as unknown as ProbeWindow).__webAudio = detached;
    detached.volume = 0.8;
    const mediaNode = new MediaElementAudioSourceNode(context, { mediaElement: detached });
    mediaNode.connect(context.destination);
    return {
      destination: result === context.destination,
      gate: (window as unknown as ProbeWindow).__gains[0].gain.value,
      muted: (window as unknown as ProbeWindow).__muted.call(element),
      desiredMute: element.muted,
      detachedMuted: (window as unknown as ProbeWindow).__muted.call(detached),
    };
  });
  expect(before).toEqual({ destination: true, gate: 0, muted: true, desiredMute: false, detachedMuted: true });
  await page.evaluate(() =>
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'ogm.entry-audio.release.v1', volume: 1 } })),
  );
  expect(
    await page.evaluate(() =>
      (window as unknown as ProbeWindow).__muted.call((window as unknown as ProbeWindow).__element),
    ),
  ).toBe(true);
  await page.evaluate(() => window.postMessage({ type: 'ogm.entry-audio.release.v1', volume: 0.5 }, '*'));
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as ProbeWindow).__muted.call((window as unknown as ProbeWindow).__element),
      ),
    )
    .toBe(false);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as ProbeWindow).__volume.call((window as unknown as ProbeWindow).__element),
        ),
      { timeout: 5000 },
    )
    .toBeCloseTo(0.4, 2);
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).__element.volume)).toBeCloseTo(0.8, 2);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as ProbeWindow).__volume.call((window as unknown as ProbeWindow).__webAudio),
        ),
      { timeout: 5000 },
    )
    .toBeCloseTo(0.8, 2);
  await page.evaluate(() => window.postMessage({ type: 'ogm.entry-audio.level.v1', volume: 0 }, '*'));
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as ProbeWindow).__volume.call((window as unknown as ProbeWindow).__element),
        ),
      { timeout: 5000 },
    )
    .toBe(0);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<audio autoplay></audio>');
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const element = document.querySelectorAll('audio')[1]!;
        return (window as unknown as ProbeWindow).__volume.call(element);
      }),
    )
    .toBe(0);
});

async function heldMusicSample(page: Page): Promise<number> {
  await page.addScriptTag({ content: ENTRY_AUDIO });
  await page.evaluate(() => {
    document.querySelector('button')!.onclick = () => {
      const context = new AudioContext();
      const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
      buffer.getChannelData(0).fill(0.2, 0, context.sampleRate * 2);
      buffer.getChannelData(0).fill(0.8, context.sampleRate * 2);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const analyser = context.createAnalyser();
      source.connect(analyser);
      analyser.connect(context.destination);
      source.start();
      void context.resume();
      Reflect.set(window, '__transportAnalyser', analyser);
    };
  });
  await page.getByRole('button', { name: 'Start' }).click({ force: true });
  await page.waitForTimeout(2_500);
  await page.evaluate(() => window.postMessage({ type: 'ogm.entry-audio.release.v1', volume: 1 }, '*'));
  let sample = 0;
  // Wait for the resumed context's first output, however slow the machine; the value is what the test judges.
  await expect
    .poll(
      async () =>
        (sample = await page.evaluate(() => {
          const analyser = Reflect.get(window, '__transportAnalyser') as AnalyserNode;
          const values = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(values);
          return values.reduce((sum, value) => sum + value, 0) / values.length;
        })),
      { intervals: [25], timeout: 10_000 },
    )
    .toBeGreaterThan(0.05);
  return sample;
}

test('held looping music starts at its intro when released', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setContent('<button>Start</button>');
  const sample = await heldMusicSample(page);
  expect(sample).toBeGreaterThan(0.05);
  expect(sample).toBeLessThan(0.35);
});

test('holds music when the host mirror is switched off despite the audioOutput query', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('https://games.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<button>Start</button>' }),
  );
  await page.goto('https://games.test/index.html?audioOutput=host');
  const sample = await heldMusicSample(page);
  expect(sample).toBeGreaterThan(0.05);
  expect(sample).toBeLessThan(0.35);
});

test('held media play waits for release instead of advancing silently', async ({ page }) => {
  await page.goto('about:blank');
  await page.evaluate(() => {
    const original = HTMLMediaElement.prototype.play;
    Reflect.set(window, '__plays', 0);
    HTMLMediaElement.prototype.play = function (...args) {
      Reflect.set(window, '__plays', (Reflect.get(window, '__plays') as number) + 1);
      return original.apply(this, args).catch(() => undefined);
    };
  });
  await page.addScriptTag({ content: ENTRY_AUDIO });
  const held = await page.evaluate(async () => {
    const element = new Audio();
    Reflect.set(window, '__media', element);
    await element.play();
    return { plays: Reflect.get(window, '__plays'), paused: element.paused };
  });
  expect(held).toEqual({ plays: 0, paused: true });
  await page.evaluate(() => window.postMessage({ type: 'ogm.entry-audio.release.v1', volume: 1 }, '*'));
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__plays'))).toBe(1);
});
