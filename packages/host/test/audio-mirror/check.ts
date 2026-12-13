/*
 * Two-origin check for host-owned game audio (#1668): an iPhone game frame's own AudioContext never starts without a tap
 * inside the frame, so its sound must reach the app's context with no tap there. The game page here is CSP-sandboxed on
 * another origin, like a games-host draft, and its real AudioContext is held suspended the way iOS holds it. The app
 * page is tapped once (the title-screen tap). Pass means: the frame's context reports 'running' with no tap in the frame,
 * its real context stayed suspended, the app's context received signal, and the game heard its short sound end.
 *
 * CI runs Chromium through mirror.spec.ts. Both engines (audio output off on this host):
 *   PULSE_SERVER=unix:/nonexistent PIPEWIRE_REMOTE=none pnpm --filter @gm/host exec tsx test/audio-mirror/check.ts
 * Headless WebKit on Linux does not enforce the iOS gesture rule, so this checks the mirror, not Safari's policy.
 */
import { createServer, type Server } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';
import { chromium, webkit, type BrowserType } from '@playwright/test';

import { AUDIO_OUTPUT } from '../../../../services/games-host/src/audio-output.js';

const hostBundle = (
  await build({
    entryPoints: [fileURLToPath(new URL('../../src/audio-output.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  })
).outputFiles[0]!.text;

/* Stand-in for iOS: the frame's real context can never resume, whatever the game does. */
const HOLD_SUSPENDED = `(() => {
  const NativeAudioContext = window.AudioContext;
  const suspend = NativeAudioContext.prototype.suspend;
  const realState = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state').get;
  window.__realState = (context) => realState.call(context);
  NativeAudioContext.prototype.resume = () => Promise.reject(new DOMException('needs a tap in this frame', 'NotAllowedError'));
  // Chromium can automatically start a context when its first source starts. Hold it explicitly for this fixture.
  window.AudioContext = class extends NativeAudioContext {
    constructor(options) {
      super(options);
      void suspend.call(this);
    }
  };
})();`;

/* An SDK-shaped game: master -> destination, a music bus with setTargetAtTime, a decoded looping track and a synth
 * buffer (zzfx-style createBuffer), all started without any tap in the frame. */
const GAME_SCRIPT = `(async () => {
  const context = new AudioContext();
  window.__context = context;
  context.resume().catch(() => {});
  const master = context.createGain();
  master.connect(context.destination);
  const music = context.createGain();
  music.gain.value = 0;
  music.connect(master);
  const wav = (() => {
    const rate = 22050, length = rate, data = new DataView(new ArrayBuffer(44 + length * 2));
    const text = (at, value) => [...value].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); data.setUint32(4, 36 + length * 2, true); text(8, 'WAVEfmt ');
    data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
    data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true);
    data.setUint16(34, 16, true); text(36, 'data'); data.setUint32(40, length * 2, true);
    for (let i = 0; i < length; i++) data.setInt16(44 + i * 2, Math.sin(i / 8) * 12000, true);
    return data.buffer;
  })();
  const track = await context.decodeAudioData(wav);
  const loop = context.createBufferSource();
  loop.buffer = track;
  loop.loop = true;
  loop.connect(music);
  loop.start(0);
  music.gain.setTargetAtTime(0.8, context.currentTime, 0.05);
  const blip = context.createBuffer(1, 4410, 44100);
  blip.getChannelData(0).forEach((_, i, data) => { data[i] = Math.sin(i / 4) * 0.5; });
  const sfx = context.createBufferSource();
  sfx.buffer = blip;
  sfx.connect(master);
  sfx.onended = () => { window.__ended = true; };
  sfx.start(context.currentTime + 0.3);
})();`;

/* The real SDK: its unlock must see 'running' and its music and zzfx must reach the app. */
const sdkBundle = (
  await build({
    stdin: {
      contents: `import { createAudio, createImportedAudio } from './src/audio/index.ts';
        import { importedFixtureBackend } from './src/audio/fixture/imported-backend.ts';
        import { GM_PAUSE_EVENT, GM_PAUSED_FLAG } from './src/audio/unlock.ts';
        const audio = createAudio({ rng: Math.random, resolveUrl: (id) => location.origin + '/' + id + '.wav' });
        window.__context = audio.context;
        window.__status = () => audio.status();
        const kind = /^\\/imported-(pcm|media|worklet)\\.html$/.exec(location.pathname)?.[1];
        if (kind) {
          const imported = createImportedAudio(audio, importedFixtureBackend(kind, '/track.wav'));
          window.__importedSources = () => imported.metrics().sources;
          window.addEventListener('message', (event) => {
            if (event.source !== window.parent || event.data?.type !== 'mirror-test-pause') return;
            const paused = event.data.paused === true;
            Reflect.set(window, GM_PAUSED_FLAG, paused);
            window.dispatchEvent(new CustomEvent(GM_PAUSE_EVENT, { detail: { paused } }));
          });
          void imported.play().catch((error) => { window.__importedError = String(error); });
        } else {
          audio.music('track', { fade: 0.05 });
          setTimeout(() => audio.zzfx([1, 0, 440, 0, 0.3]), 300);
        }`,
      resolveDir: fileURLToPath(new URL('../../../sdk/', import.meta.url)),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    external: ['tone'],
    write: false,
  })
).outputFiles[0]!.text;

const gamePage = (script: string) =>
  `<!doctype html><script>${HOLD_SUSPENDED}</script><script src="/shim.js"></script><script>${script}</script>`;

/* One second of a 22.05 kHz sine as 16-bit PCM WAV. */
const wav = (() => {
  const rate = 22_050;
  const data = Buffer.alloc(44 + rate * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + rate * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) data.writeInt16LE(Math.round(Math.sin(i / 8) * 12_000), 44 + i * 2);
  return data;
})();

const appHtml = (game: string) => `<!doctype html><body><button id="tap">tap</button><script type="module">
${hostBundle}
const context = new AudioContext();
const analyser = context.createAnalyser();
analyser.connect(context.destination);
window.__appContext = context;
window.__peak = 0;
window.__rms = 0;
window.__started = false;
document.getElementById('tap').addEventListener('click', () => {
  context.resume();
  const iframe = document.createElement('iframe');
  hostAudioOutput(iframe, { context, destination: analyser, onStart: () => { window.__started = true; } });
  iframe.src = '${game}/' + location.hash.slice(1) + '.html?audioOutput=host';
  document.body.append(iframe);
  const samples = new Float32Array(analyser.fftSize);
  setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    for (const value of samples) window.__peak = Math.max(window.__peak, Math.abs(value));
    window.__rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
  }, 20);
});
</script>`;

const serve = (port: number, routes: Record<string, [string | Buffer, string, Record<string, string>?]>) =>
  new Promise<Server>((resolve, reject) => {
    const server = createServer((request, response) => {
      const route = routes[new URL(request.url ?? '/', 'http://x').pathname];
      if (!route) return response.writeHead(404).end();
      response.writeHead(200, { 'content-type': route[1], ...route[2] }).end(route[0]);
    });
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

/* How long one game may take to reach the app's context and finish its short sound. */
const SETTLE_MS = 30_000;
const GAMES = ['graph', 'sdk', 'imported-pcm', 'imported-media', 'imported-worklet'] as const;

export type MirrorResult = { name: string; pass: boolean; result: Record<string, unknown> };
export type Engine = [string, BrowserType, string[]];
export const ENGINES: Engine[] = [
  ['chromium', chromium, ['--autoplay-policy=user-gesture-required']],
  ['webkit', webkit, []],
];

export async function checkAudioMirror(engines: Engine[]): Promise<MirrorResult[]> {
  const servers: Server[] = [];
  try {
    const gameRoutes: Record<string, [string, string, Record<string, string>]> = Object.fromEntries(
      GAMES.map((game) => [
        `/${game}.html`,
        [
          gamePage(game === 'graph' ? GAME_SCRIPT : sdkBundle),
          'text/html',
          { 'content-security-policy': 'sandbox allow-scripts' },
        ],
      ]),
    );
    const gameServer = await serve(0, {
      ...gameRoutes,
      '/track.wav': [wav, 'audio/wav', { 'access-control-allow-origin': '*' }],
      '/shim.js': [AUDIO_OUTPUT, 'text/javascript'],
    });
    servers.push(gameServer);
    const gameAddress = gameServer.address();
    if (!gameAddress || typeof gameAddress === 'string') throw new Error('Game server has no TCP address');
    const gameUrl = `http://localhost:${gameAddress.port}`;
    const appServer = await serve(0, { '/': [appHtml(gameUrl), 'text/html'] });
    servers.push(appServer);
    const appAddress = appServer.address();
    if (!appAddress || typeof appAddress === 'string') throw new Error('App server has no TCP address');
    const appUrl = `http://127.0.0.1:${appAddress.port}`;
    const results: MirrorResult[] = [];
    for (const [engineName, engine, args] of engines)
      for (const game of GAMES) {
        const name = `${engineName} ${game}`;
        const fromSdk = game !== 'graph';
        const imported = game.startsWith('imported-');
        // The existing loading-music signal ignores individual buffers shorter than 50 ms.
        const expectsOnStart = game !== 'imported-pcm' && game !== 'imported-worklet';
        const browser = await engine.launch({ args });
        try {
          const page = await browser.newPage();
          await page.goto(`${appUrl}/#${game}`);
          await page.click('#tap');
          /* Wait for the outcome, not a fixed time: a loaded CI runner took longer than the old 5 s + 800 ms (#2002).
           * A mirror that never plays still fails, at the deadline, with the same result fields. */
          const deadline = Date.now() + SETTLE_MS;
          await page
            .waitForFunction(
              (expectsOnStart) => {
                const w = window as unknown as { __started: boolean; __peak: number };
                return (!expectsOnStart || w.__started) && w.__peak > 0.1;
              },
              expectsOnStart,
              { timeout: SETTLE_MS },
            )
            .catch(() => undefined);
          const frame = page.frames().find((candidate) => candidate.url().startsWith(gameUrl))!;
          await frame
            .waitForFunction(
              (sdk) => {
                const w = window as unknown as { __ended?: boolean; __status?: () => string };
                return sdk ? w.__status?.() === 'on' : w.__ended === true;
              },
              fromSdk,
              { timeout: Math.max(1, deadline - Date.now()) },
            )
            .catch(() => undefined);
          const frameRealState = await frame.evaluate(() => {
            const w = window as unknown as { __context: AudioContext; __realState: (c: AudioContext) => string };
            return w.__realState(w.__context);
          });
          let pausePassed = !imported;
          if (imported) {
            const setPaused = (paused: boolean) =>
              page.evaluate((value) => {
                document
                  .querySelector('iframe')
                  ?.contentWindow?.postMessage({ type: 'mirror-test-pause', paused: value }, '*');
              }, paused);
            await setPaused(true);
            const stopped = await frame
              .waitForFunction(
                () => (window as unknown as { __importedSources(): number }).__importedSources() === 0,
                null,
                { timeout: 5_000 },
              )
              .then(
                () => true,
                () => false,
              );
            const quiet = await page
              .waitForFunction(() => (window as unknown as { __rms: number }).__rms < 0.001, null, { timeout: 5_000 })
              .then(
                () => true,
                () => false,
              );
            await setPaused(false);
            const resumed = await page
              .waitForFunction(() => (window as unknown as { __rms: number }).__rms > 0.04, null, { timeout: 5_000 })
              .then(
                () => true,
                () => false,
              );
            pausePassed = stopped && quiet && resumed;
          }
          const result = {
            appState: await page.evaluate(
              () => (window as unknown as { __appContext: AudioContext }).__appContext.state,
            ),
            appPeak: await page.evaluate(() => (window as unknown as { __peak: number }).__peak),
            started: await page.evaluate(() => (window as unknown as { __started: boolean }).__started),
            frameState: await frame.evaluate(() => (window as unknown as { __context: AudioContext }).__context.state),
            frameRealState,
            frameTime: await frame.evaluate(
              () => (window as unknown as { __context: AudioContext }).__context.currentTime,
            ),
            ended: await frame.evaluate(() => (window as unknown as { __ended?: boolean }).__ended === true),
            sdkStatus: await frame.evaluate(() => (window as unknown as { __status?: () => string }).__status?.()),
            importedError: await frame.evaluate(
              () => (window as unknown as { __importedError?: string }).__importedError,
            ),
            pausePassed,
          };
          const pass =
            result.appState === 'running' &&
            result.frameState === 'running' &&
            result.frameRealState !== 'running' &&
            result.appPeak > 0.1 &&
            (!expectsOnStart || result.started) &&
            (fromSdk ? result.sdkStatus === 'on' : result.ended) &&
            result.pausePassed &&
            result.frameTime > 0;
          results.push({ name, pass, result });
        } finally {
          await browser.close();
        }
      }
    return results;
  } finally {
    for (const server of servers) server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const engines = process.argv.includes('--chromium-only') ? ENGINES.filter(([name]) => name === 'chromium') : ENGINES;
  const results = await checkAudioMirror(engines);
  for (const { name, pass, result } of results)
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`, JSON.stringify(result));
  process.exit(results.every((entry) => entry.pass) ? 0 : 1);
}
