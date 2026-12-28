import { expect, test } from '@playwright/test';
import { AUDIO_OUTPUT } from '../../src/audio-output';

type ProbeWindow = Window & { __ops: unknown[][]; __port: MessagePort; __ended: number; __resume: () => Promise<void> };

/*
 * Where the frame's own context runs (Chromium after a tap in the game), a sound ended there on the frame's clock, long
 * before the app played it. A game that disconnects its sources in onended (House of Loki) cut every sound in the app.
 */
test("fires a mirrored sound's onended when the app reports it, not when the frame's own context ends it", async ({
  page,
}) => {
  await page.route('https://game.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="height:100vh"></body>' }),
  );
  await page.goto('https://game.test/?audioOutput=host');
  await page.evaluate(() => {
    (window as unknown as ProbeWindow).__resume = AudioContext.prototype.resume;
  });
  await page.addScriptTag({ content: AUDIO_OUTPUT });
  await page.evaluate(() => {
    const probe = window as unknown as ProbeWindow;
    const channel = new MessageChannel();
    probe.__ops = [];
    channel.port2.onmessage = ({ data }) => probe.__ops.push(...((data?.ops ?? []) as unknown[][]));
    probe.__port = channel.port2;
    window.postMessage({ ogmAudioOutput: 'host' }, '*', [channel.port1]);
    document.body.addEventListener('click', () => {
      const context = new AudioContext();
      void probe.__resume.call(context);
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 441, 44_100);
      source.connect(context.destination);
      probe.__ended = 0;
      source.onended = () => (probe.__ended += 1);
      source.start(0);
    });
  });
  await page.mouse.click(10, 10);
  // The 10 ms buffer has long ended on the frame's own clock.
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as ProbeWindow).__ended)).toBe(0);
  await page.evaluate(() => {
    const probe = window as unknown as ProbeWindow;
    const id = probe.__ops.find(([kind, , , method]) => kind === 'node' && method === 'createBufferSource')![1];
    probe.__port.postMessage({ ended: [id] });
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as ProbeWindow).__ended)).toBe(1);
});
