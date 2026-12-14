import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { launch } from '../src/browser.js';
import { driveJourney } from '../src/qa/drive.js';
import { soloJourneySchema } from '../src/qa/journey.js';

/* A game that earns a coin per tap; with `persist` it keeps its save in localStorage, else it forgets it on reload. */
const PAGE =
  '<body style="background:#284"><button id="play" style="width:200px;height:80px">coin</button><script src="/game.js"></script></body>';
const GAME = (persist: boolean) => `const persist = ${persist};
let state = persist && localStorage.save ? JSON.parse(localStorage.save) : { coins: 0, level: 1 };
document.getElementById('play').onclick = () => {
  state = { ...state, coins: state.coins + 1 };
  if (persist) localStorage.save = JSON.stringify(state);
};
window.__gm = { ready: true, renderGameToText: () => ({ state }) };
`;

it('gm qa drive --save-round-trip diffs serialize() across a reload of the app page', async () => {
  const app = createServer((req, res) => {
    if (req.url === '/api/v1/me') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"user":{"id":"qa"}}');
      return;
    }
    res.end('<iframe src="http://localhost:39998/g/game/build/index.html" style="width:300px;height:300px"></iframe>');
  });
  let persist = false;
  const game = createServer((req, res) => {
    const script = req.url === '/game.js';
    res.setHeader('content-type', script ? 'text/javascript' : 'text/html');
    res.end(script ? GAME(persist) : PAGE);
  });
  await Promise.all([
    new Promise<void>((r) => app.listen(0, '127.0.0.1', r)),
    new Promise<void>((r) => game.listen(0, '127.0.0.1', r)),
  ]);
  const appUrl = `http://127.0.0.1:${(app.address() as { port: number }).port}/play/game`;
  const gameUrl = `http://127.0.0.1:${(game.address() as { port: number }).port}/`;
  const dir = mkdtempSync(join(tmpdir(), 'qa-save-'));
  const storage = join(dir, 'storage.json');
  writeFileSync(storage, JSON.stringify({ cookies: [], origins: [] }));
  const journey = (persist: boolean) =>
    soloJourneySchema.parse({
      name: persist ? 'saves' : 'forgets',
      viewport: 'phone',
      steps: [
        { do: 'tap', selector: '#play' },
        { do: 'tap', selector: '#play' },
      ],
    });
  const browser = await launch(process.env.GM_VERIFY_SOFTWARE_GL === '1');
  try {
    const options = {
      outDir: dir,
      app: { url: appUrl, storageState: storage },
      ffmpegBinary: 'missing-ffmpeg',
      saveRoundTrip: true,
    };
    const forgets = await driveJourney(browser, gameUrl, journey(false), options);
    expect(forgets.saveRoundTrip).toEqual({ ok: false, differences: ['coins'] });
    expect(forgets.verdict).toBe('fail');
    persist = true;
    const saves = await driveJourney(browser, gameUrl, journey(true), options);
    expect(saves.steps.every((step) => step.ok)).toBe(true);
    expect(saves.saveRoundTrip).toEqual({ ok: true, differences: [] });
    expect(saves.verdict).toBe('pass');
  } finally {
    await browser.close();
    await Promise.all([
      new Promise<void>((r) => app.close(() => r())),
      new Promise<void>((r) => game.close(() => r())),
    ]);
  }
});
