import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { command } from '../src/commands/qa/health-check.js';
import type { GmContext } from '../src/command.js';
import * as frameControl from '../src/qa-frame-control.js';

/* #3766: the whole command, for a player whose games list opens the game while the game's link may not. */
let server: Server;
let origin: string;
let games: string; // Another address than the app's, as in production.
let root: string;
let link: 'works' | 'dead' | 'stalls' = 'works';
let asked: string[] = [];

/* The same play screen for both ways in. Only the link asks for the version's design first. */
const app = () => `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<div data-game-id="g1"><button id="tile">Game</button></div><script>
  const play = (starts) => {
    for (const t of starts ? ['ready', 'load.done', 'load.frame'] : []) window.__playTrace.push({ ms: 1, dir: 'in', t, n: 1 });
    document.body.insertAdjacentHTML('beforeend',
      '<div class="game-frame"><iframe sandbox="allow-scripts" src="${games}/g/g1/b1/index.html"></iframe></div>' +
      '<button id="menu" aria-label="Menu">Menu</button>');
    document.querySelector('#menu').onclick = () =>
      document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="Menu">Menu</div>');
  };
  if (location.pathname === '/g/g1') fetch('/api/v1/games/g1/builds/b1/design').then((answer) =>
    answer.ok ? play(${link !== 'stalls'}) : document.body.insertAdjacentHTML('beforeend', '<button>Try again</button>'));
  document.querySelector('#tile').onclick = () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="games-spotlight"><button class="games-play">Play</button></div>');
    document.querySelector('.games-play').onclick = () => { history.pushState({}, '', '/g/g1'); play(true); };
  };
</script>`;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'health-link-'));
  server = createServer((req, res) => {
    const path = new URL(req.url!, origin).pathname;
    asked.push(path);
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('content-type', 'application/json');
    if (path === '/api/v1/me')
      return res.end(JSON.stringify({ user: { id: 'player' }, capability: 'player', platformRole: 'none' }));
    if (path === '/api/v1/games/g1') return res.end(JSON.stringify({ ownerId: 'owner' }));
    if (path.endsWith('/design')) {
      res.statusCode = link === 'dead' ? 404 : 200;
      return res.end(link === 'dead' ? '{"error":"build_not_found"}' : '{}');
    }
    if (path === '/g/g1/b1/manifest.json') return res.end(JSON.stringify({ playArea: { tap: 'Play' } }));
    res.setHeader('content-type', 'text/html');
    if (path === '/g/g1/b1/index.html')
      return res.end(`<canvas width="200" height="100"></canvas><button onclick="this.remove()">Play</button><script>
        const ctx = document.querySelector('canvas').getContext('2d');
        ctx.fillStyle = 'red'; ctx.fillRect(0, 0, 100, 100); ctx.fillStyle = 'blue'; ctx.fillRect(100, 0, 100, 100);
      </script>`);
    return res.end(app());
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  origin = `http://127.0.0.1:${address.port}`;
  games = `http://localhost:${address.port}`;
  mkdirSync(join(root, 'env'));
  writeFileSync(join(root, 'env', 'api.env'), `OGM_APP_ORIGIN=${origin}\nOGM_GAMES_ORIGIN=${games}\n`);
  writeFileSync(
    join(root, 'env', 'qa-health-player.env'),
    'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n',
    { mode: 0o600 },
  );
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  asked = [];
  vi.spyOn(frameControl, 'measureBlankFrameRate').mockResolvedValue(60);
  vi.spyOn(frameControl, 'measureRenderedFrameRate').mockResolvedValue(60);
});
afterEach(() => vi.restoreAllMocks());

async function check(out: string) {
  const ctx = {
    cwd: root,
    config: { verifySoftwareGl: true, verifyQueue: false, runtimeDir: root },
    env: { OGM_ENV_DIR: join(root, 'env') },
    json: false,
    out: () => {},
    err: () => {},
  } as unknown as GmContext;
  const code = await command.run(ctx, ['g1', 'b1'], { role: 'player', device: 'android', out, 'expect-build': true });
  const report = JSON.parse(readFileSync(join(root, out, 'health-check.json'), 'utf8')) as { failures: string[] };
  return { code, failures: report.failures };
}

it('passes a game that opens from the list and through its link', async () => {
  link = 'works';
  expect(await check('works')).toEqual({ code: 0, failures: [] });
  expect(asked).toContain('/api/v1/games/g1/builds/b1/design');
}, 120_000);

it('fails a game whose link is dead, with what the player sees and the request that failed', async () => {
  link = 'dead';
  expect(await check('dead')).toEqual({
    code: 1,
    failures: ['the link to the game shows Try again', `HTTP 404 ${origin}/api/v1/games/g1/builds/b1/design`],
  });
  expect(readFileSync(join(root, 'dead', 'end.png')).length).toBeGreaterThan(0);
}, 120_000);

/* The link waits 150 s for a first frame; the test shortens that wait and changes nothing else. */
async function shortLinkWait() {
  const links = await import('../src/qa-game-link.js');
  const open = links.openGameLink;
  vi.spyOn(links, 'openGameLink').mockImplementation((page, target, expectBuild) =>
    open(page, target, expectBuild, 3_000),
  );
}

it('does not blame the game for a link that a starved host did not finish', async () => {
  link = 'stalls';
  await shortLinkWait();
  vi.spyOn(frameControl, 'measureRenderedFrameRate').mockResolvedValueOnce(60).mockResolvedValueOnce(4);
  expect(await check('slow')).toEqual({
    code: 75,
    failures: [
      'the link to the game did not reach a ready first frame',
      'inconclusive: host frame control failed or fell below 20 fps',
    ],
  });
}, 120_000);

it('fails a link whose game never starts on a healthy host', async () => {
  link = 'stalls';
  await shortLinkWait();
  expect(await check('stalled')).toEqual({
    code: 1,
    failures: ['the link to the game did not reach a ready first frame'],
  });
}, 120_000);
