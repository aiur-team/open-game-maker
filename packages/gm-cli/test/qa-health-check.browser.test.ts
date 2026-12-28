import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as frameControl from '../src/qa-frame-control.js';
import * as healthCheck from '../src/qa-health-check.js';
import * as concurrentFrames from '../src/qa-concurrent-frame-control.js';
import { command } from '../src/commands/qa/health-check.js';
import type { GmContext } from '../src/command.js';

let server: Server;
let origin: string;
let root: string;
let broken = false;
let missingAsset = false;
let requireStick = false;
let dragOnly = false;
let coveredStick = false;
let animatedNoop = false;
let noSignal = false;
let canvasTitle = false;
let triggerSave = false;
let saveWrites = 0;
let qaSession = false;
let playerSession = false;
let makerSession = false;
let agentDenial: 'expected' | 'unauthenticated' | undefined;
let gameDenial: string | undefined;
let delayedFrame = false;
let omitFrame = false;
let missingMenu = false;
let coveredMenu = false;
let playerMenu = false;
let stuckLoading = false;
let checkIphoneDpr = false;
let missingTapTarget = false;
let starvedGame = false;
let apiUptimeSec = 3_600;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'health-browser-'));
  server = createServer((req, res) => {
    const path = new URL(req.url!, origin).pathname;
    if (req.method !== 'GET' && (path.startsWith('/api/v1/games/g1/saves') || path.startsWith('/api/v1/saves/g1'))) {
      saveWrites += 1;
      return res.end('{}');
    }
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('content-type', 'application/json');
    if (path === '/healthz') return res.end(JSON.stringify({ ok: true, service: 'api', uptimeSec: apiUptimeSec }));
    if (path === '/api/v1/me')
      return res.end(
        JSON.stringify({
          user: { id: qaSession ? 'qa' : playerSession ? 'player' : makerSession ? 'maker' : 'owner' },
          capability: playerSession ? 'player' : 'creator',
          platformRole: qaSession ? 'qa' : 'none',
        }),
      );
    if (path === '/api/v1/games/g1/play' && req.method === 'POST') {
      res.statusCode = 403;
      return res.end('{}');
    }
    if (agentDenial && ['/api/v1/jobs', '/api/v1/games/g1/commands'].includes(path)) {
      res.statusCode = 401;
      return res.end(
        JSON.stringify({ error: agentDenial === 'expected' ? 'fresh_sign_in_required' : 'unauthenticated' }),
      );
    }
    if (
      ['/api/v1/jobs', '/api/v1/games/g1/commands', '/api/v1/me/core-commands', '/api/v1/me/executor/thread'].includes(
        path,
      )
    ) {
      res.statusCode = 403;
      return res.end('{}');
    }
    if (path === '/api/v1/games/g1/published') {
      res.statusCode = 404;
      return res.end('{}');
    }
    if (path === '/api/v1/games/g1') {
      if (gameDenial) {
        res.statusCode = gameDenial === 'game_not_found' ? 404 : 403;
        return res.end(JSON.stringify({ error: gameDenial }));
      }
      return res.end(JSON.stringify({ ownerId: 'owner' }));
    }
    if (path === '/g/g1/b1/manifest.json')
      return res.end(
        JSON.stringify({
          playArea: { tap: missingTapTarget ? 'Start' : canvasTitle ? '@0.5,0.8' : 'Play' },
          ...(requireStick ? { inputs: { actions: { move: 'stick' } } } : {}),
        }),
      );
    if (path === '/g/g1/b1/missing.js') {
      res.statusCode = 404;
      return res.end('missing');
    }
    res.setHeader('content-type', 'text/html');
    if (path === '/g/g1/b1/index.html')
      return res.end(
        `${starvedGame ? '<script>requestAnimationFrame = () => 0;</script>' : ''}<style>canvas { display:block; width:200px; height:100px } ${animatedNoop ? 'html { animation: pulse .8s steps(2,end) infinite } @keyframes pulse { from { background: red } to { background: blue } }' : ''}</style>${canvasTitle ? '<canvas width="200" height="100" style="width:200px;height:100px" onclick="if(Math.abs(event.offsetX-100)>2||Math.abs(event.offsetY-80)>2)console.error(\'wrong canvas coordinates\');this.remove()"></canvas>' : '<canvas width="200" height="100"></canvas><button onclick="this.remove()">Play</button>'}<script>const canvas = document.querySelector("canvas"); const ctx = canvas.getContext("2d"); ctx.fillStyle = "red"; ctx.fillRect(0, 0, 100, 100); ctx.fillStyle = "blue"; ctx.fillRect(100, 0, 100, 100); ${noSignal ? '' : 'window.__ogmHealth={inputRevision:0};'} ${dragOnly ? 'window.addEventListener("message", e => { if (e.data === "drag") window.__ogmHealth.inputRevision++; });' : ''} document.body.addEventListener("pointerdown",()=>{ ${animatedNoop || noSignal || dragOnly ? '' : 'window.__ogmHealth.inputRevision++; document.body.style.background=document.body.style.background==="red"?"blue":"red";'} }); ${missingAsset ? "fetch('/g/g1/b1/missing.js'); fetch('http://127.0.0.1:65535/refused').catch(() => {}); console.error('failed /d/g1/b1/secret/file');" : ''}</script>`,
      );
    return res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div data-game-id="g1"><button id="tile">Game</button></div><script>
      ${checkIphoneDpr ? "if (devicePixelRatio !== 1) console.error('unexpected iphone dpr');" : ''}
      ${playerSession || makerSession || agentDenial ? "fetch('/api/v1/jobs'); fetch('/api/v1/games/g1/commands'); fetch('/api/v1/me/core-commands'); fetch('/api/v1/me/executor/thread'); fetch('/api/v1/games/g1/published');" : ''}
      ${qaSession ? "fetch('/api/v1/me/core-commands'); fetch('/api/v1/me/executor/thread');" : ''}
      document.querySelector('#tile').onclick = () => {
        document.body.insertAdjacentHTML('beforeend', '<div class="games-spotlight"><button class="games-play">Play game</button></div>');
        document.querySelector('.games-play').onclick = () => {
          history.pushState({}, '', '/g/g1');
          ${qaSession ? "fetch('/api/v1/games/g1/play', { method: 'POST' });" : ''}
          ${
            broken
              ? "document.body.insertAdjacentHTML('beforeend', '<button>Try again</button>');"
              : `
          window.__playTrace.push({ms: 1, dir: 'in', t: 'ready', n: 1});
          ${omitFrame ? '' : "window.__playTrace.push({ms: 1, dir: 'in', t: 'load.done', n: 1});"}
          ${omitFrame ? '' : delayedFrame ? "document.body.insertAdjacentHTML('beforeend', '<div class=game-loading-layer>Loading</div>'); setTimeout(() => { window.__playTrace.push({ms: 2500, dir: 'in', t: 'load.frame', n: 1}); document.querySelector('.game-loading-layer').remove(); }, 2500);" : "window.__playTrace.push({ms: 1, dir: 'in', t: 'load.frame', n: 1});"}
          ${stuckLoading ? "document.body.insertAdjacentHTML('beforeend', '<div class=game-loading-layer>Loading</div>');" : ''}
          document.body.insertAdjacentHTML('beforeend', '<div class="game-frame"><iframe sandbox="allow-scripts" src="/g/g1/b1/index.html"></iframe></div>${missingMenu ? '' : '<button id="menu" aria-label="Menu">Menu</button>'}');
          ${
            dragOnly
              ? `document.body.insertAdjacentHTML('beforeend', '<div data-stick="move" style="position:fixed;left:20px;bottom:40px;width:100px;height:100px;touch-action:none"></div>');
          let dragging = false;
          const stick = document.querySelector('[data-stick="move"]');
          stick.addEventListener('pointerdown', () => { dragging = true; });
          stick.addEventListener('pointermove', e => { if (dragging && e.clientX > 80) document.querySelector('iframe').contentWindow.postMessage('drag', '*'); });
          stick.addEventListener('pointerup', () => { dragging = false; });`
              : ''
          }
          ${coveredStick ? "document.body.insertAdjacentHTML('beforeend', '<div style=\"position:fixed;left:20px;bottom:40px;width:100px;height:100px;z-index:100\"></div>');" : ''}
          ${coveredMenu ? "document.body.insertAdjacentHTML('beforeend', '<div style=\"position:fixed;inset:0;z-index:100\"></div>');" : ''}
          const menu = document.querySelector('#menu'); if (menu) menu.onclick = () => { ${triggerSave ? "fetch('/api/v1/games/g1/saves/auto',{method:'PUT'}).catch(()=>{}); fetch('/api/v1/saves/g1/lease',{method:'POST'}).catch(()=>{});" : ''} document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="${playerMenu ? 'Menu' : 'Paused'}">Menu</div>'); };`
          }
        };
      };
    if (location.pathname === '/g/g1') for (const button of ['#tile', '.games-play']) document.querySelector(button).click();</script>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server did not bind');
  origin = `http://127.0.0.1:${address.port}`;
  mkdirSync(join(root, 'env'));
  writeFileSync(join(root, 'env', 'api.env'), `OGM_APP_ORIGIN=${origin}\nOGM_GAMES_ORIGIN=${origin}\n`);
  writeFileSync(
    join(root, 'env', 'qa-health-owner-g1.env'),
    'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n',
    { mode: 0o600 },
  );
  writeFileSync(
    join(root, 'env', 'qa-health-player.env'),
    'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n',
    { mode: 0o600 },
  );
  writeFileSync(
    join(root, 'env', 'qa-health-maker.env'),
    'OGM_QA_SESSION_COOKIE_NAME=session\nOGM_QA_SESSION_COOKIE=test\n',
    { mode: 0o600 },
  );
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  rmSync(root, { recursive: true, force: true });
});

async function check(
  device: string,
  out: string,
  build = 'b1',
  expectBuild = false,
  role = 'owner',
  output?: string[],
) {
  const ctx = {
    cwd: root,
    config: { verifySoftwareGl: true, verifyQueue: false, runtimeDir: root },
    env: { OGM_ENV_DIR: join(root, 'env') },
    json: !!output,
    out: (line: string) => output?.push(line),
    err: () => {},
  } as unknown as GmContext;
  return command.run(ctx, ['g1', build], { role, device, out, 'expect-build': expectBuild });
}

describe('real tile-to-pause check', () => {
  beforeEach(() => {
    vi.spyOn(frameControl, 'measureBlankFrameRate').mockResolvedValue(60);
    vi.spyOn(frameControl, 'measureRenderedFrameRate').mockResolvedValue(60);
  });
  afterEach(() => vi.restoreAllMocks());
  it('uses DPR 1 for the iPhone interaction context', async () => {
    checkIphoneDpr = true;
    try {
      expect(await check('iphone', 'iphone-dpr')).toBe(0);
      const report = JSON.parse(readFileSync(join(root, 'iphone-dpr', 'health-check.json'), 'utf8'));
      expect(report.emulatedDeviceScaleFactor).toBe(1);
    } finally {
      checkIphoneDpr = false;
    }
  }, 120_000);
  it('accepts the player menu after opening it', async () => {
    playerMenu = true;
    try {
      expect(await check('android', 'player-menu')).toBe(0);
      const report = JSON.parse(readFileSync(join(root, 'player-menu', 'health-check.json'), 'utf8'));
      expect(report.observedBuildMatches).toBe(true);
      expect(report.observedBuild).toBe('b1');
      expect(report.frameReadiness).toMatchObject({ iframeVisible: true, canvasCount: 1, loadingVisible: false });
      expect(report.frameReadiness.spreads[0]).toBeGreaterThanOrEqual(4);
      expect(report.frameReadiness.captureErrors).toEqual([null]);
    } finally {
      playerMenu = false;
    }
  }, 120_000);
  it('records the last readiness sample when loading never clears', async () => {
    stuckLoading = true;
    try {
      expect(await check('android', 'stuck-loading')).toBe(1);
      const report = JSON.parse(readFileSync(join(root, 'stuck-loading', 'health-check.json'), 'utf8'));
      expect(report.failures).toContain('game did not reach a ready first frame');
      expect(report.frameReadiness).toMatchObject({ iframeVisible: true, canvasCount: 1, loadingVisible: true });
      expect(report.frameReadiness.spreads[0]).toBeGreaterThanOrEqual(4);
    } finally {
      stuckLoading = false;
    }
  }, 240_000);
  it('records a capture timeout without passing readiness', async () => {
    vi.spyOn(healthCheck, 'healthCaptureFrame').mockResolvedValue({ error: 'timeout' });
    vi.spyOn(concurrentFrames, 'measureScopedConcurrentFrames').mockResolvedValue({
      neutral: {
        state: 'complete',
        sample: {
          frames: 90,
          elapsedMs: 3000,
          startedAtMs: 1000,
          endedAtMs: 4000,
          visibilityStart: 'visible',
          visibilityEnd: 'visible',
        },
      },
      game: { state: 'timeout' },
    });
    /* No capture finished while the game frame kept drawing: the host starved the capture, not the game (#2260). */
    expect(await check('android', 'capture-timeout', 'b2')).toBe(75);
    const report = JSON.parse(readFileSync(join(root, 'capture-timeout', 'health-check.json'), 'utf8'));
    expect(report.failures, JSON.stringify(report.failures)).toContain('game did not reach a ready first frame');
    expect(report.gameFrames).toBeGreaterThanOrEqual(10);
    expect(report.failures).toContain(
      `inconclusive: host capture starvation (${report.captureIntervals.length} canvas captures timed out)`,
    );
    expect(report.frameReadiness.spreads).toEqual([null]);
    expect(report.observedBuildMatches).toBe(false);
    expect(report.observedBuild).toBeUndefined();
    expect(report.frameReadiness.captureErrors).toEqual(['timeout']);
    expect(report.captureIntervals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ error: 'timeout', startedAtMs: expect.any(Number), endedAtMs: expect.any(Number) }),
      ]),
    );
    expect(
      report.captureIntervals.every(
        (entry: { startedAtMs: number; endedAtMs: number }) => entry.endedAtMs >= entry.startedAtMs,
      ),
    ).toBe(true);
    expect(report.concurrentFrames).toMatchObject({ neutral: { state: 'complete' }, game: { state: 'timeout' } });
  }, 240_000);
  it('continues the health check while a timeout probe is pending', async () => {
    const capture = healthCheck.healthCaptureFrame;
    let calls = 0;
    let laterCapture = false;
    let probeFallback = false;
    let finishProbe: (() => void) | undefined;
    vi.spyOn(healthCheck, 'healthCaptureFrame').mockImplementation(async (screenshot) => {
      calls++;
      if (calls === 1) return { error: 'timeout' };
      laterCapture = true;
      finishProbe?.();
      return capture(screenshot);
    });
    const probe = vi.spyOn(concurrentFrames, 'measureScopedConcurrentFrames').mockImplementation(
      () =>
        new Promise((resolve) => {
          const result = { neutral: { state: 'timeout' as const }, game: { state: 'timeout' as const } };
          const timer = setTimeout(() => {
            probeFallback = true;
            resolve(result);
          }, 15_000);
          finishProbe = () => {
            clearTimeout(timer);
            resolve(result);
          };
          if (laterCapture) finishProbe();
        }),
    );
    const output: string[] = [];
    const result = await check('android', 'probe-pending', 'b1', false, 'owner', output);
    expect(result, output.join('\n')).toBe(0);
    expect(probe).toHaveBeenCalledOnce();
    expect(laterCapture).toBe(true);
    expect(probeFallback).toBe(false);
  }, 120_000);
  it('rechecks a first-frame timeout with expected denials while the game is open', async () => {
    playerSession = true;
    omitFrame = true;
    const blank = vi.spyOn(frameControl, 'measureBlankFrameRate').mockResolvedValue(60);
    const rendered = vi
      .spyOn(frameControl, 'measureRenderedFrameRate')
      .mockResolvedValueOnce(60)
      .mockResolvedValueOnce(4);
    try {
      expect(await check('android', 'post-starved', 'b1', false, 'player')).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'post-starved', 'health-check.json'), 'utf8'));
      expect(report.httpErrors).toContain(`HTTP 403 ${origin}/api/v1/jobs`);
      expect(report.failures).toContain('game did not reach a ready first frame');
      expect(report.frameControl.postRendered).toBe(4);
    } finally {
      playerSession = false;
      omitFrame = false;
      blank.mockRestore();
      rendered.mockRestore();
    }
  }, 240_000);
  it('reports host starvation as inconclusive before attributing a game failure', async () => {
    const blank = vi.spyOn(frameControl, 'measureBlankFrameRate').mockResolvedValue(60);
    const rendered = vi.spyOn(frameControl, 'measureRenderedFrameRate').mockResolvedValue(4);
    try {
      expect(await check('iphone', 'starved')).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'starved', 'health-check.json'), 'utf8'));
      expect(report.frameControl).toEqual({ blank: 60, rendered: 4 });
      expect(report.failures).toEqual(['inconclusive: host frame control failed or fell below 20 fps']);
    } finally {
      blank.mockRestore();
      rendered.mockRestore();
    }
  }, 120_000);
  it('reports a tap timeout in a starved game frame as inconclusive', async () => {
    /* Blobs on the host's software WebKit drew 0 game frames in 3 s while controls ran at 50 fps; taps wait for frames. */
    missingTapTarget = true;
    starvedGame = true;
    try {
      expect(await check('iphone', 'tap-starved', 'b1', false, 'owner')).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'tap-starved', 'health-check.json'), 'utf8'));
      expect(report.gameFrames).toBe(0);
      expect(report.failures).toEqual([
        'locator.tap: Timeout 30000ms exceeded.',
        'inconclusive: host frame starvation (game 0 frames in 3 s)',
      ]);
    } finally {
      missingTapTarget = false;
      starvedGame = false;
    }
  }, 240_000);
  it('keeps a tap timeout a game failure when the game frame keeps drawing', async () => {
    missingTapTarget = true;
    try {
      expect(await check('iphone', 'tap-missing', 'b1', false, 'owner')).toBe(1);
      const report = JSON.parse(readFileSync(join(root, 'tap-missing', 'health-check.json'), 'utf8'));
      expect(report.gameFrames).toBeGreaterThanOrEqual(10);
      expect(report.failures).toEqual(['locator.tap: Timeout 30000ms exceeded.']);
    } finally {
      missingTapTarget = false;
    }
  }, 240_000);
  it('reports an unavailable frame control as inconclusive', async () => {
    const blank = vi.spyOn(frameControl, 'measureBlankFrameRate').mockRejectedValue(new Error('control timed out'));
    try {
      expect(await check('iphone', 'control-error')).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'control-error', 'health-check.json'), 'utf8'));
      expect(report.failures).toEqual(['inconclusive: host frame control failed or fell below 20 fps']);
    } finally {
      blank.mockRestore();
    }
  }, 120_000);
  it('waits for a delayed first-frame signal after loading completes', async () => {
    delayedFrame = true;
    try {
      expect(await check('iphone', 'delayed-frame')).toBe(0);
      const report = JSON.parse(readFileSync(join(root, 'delayed-frame', 'health-check.json'), 'utf8'));
      expect(report.trace.some((entry: { t: string }) => entry.t === 'load.frame')).toBe(true);
    } finally {
      delayedFrame = false;
    }
  }, 120_000);
  it.each([
    ['game_not_found', true],
    ['coming_soon', true],
    ['game_hidden', false],
  ])(
    'reports the explicit %s denial without guessing from the status',
    async (denial, missingQaInvite) => {
      playerSession = true;
      gameDenial = denial as string;
      try {
        const output: string[] = [];
        expect(await check('android', `denial-${denial}`, 'b1', false, 'player', output)).toBe(1);
        const report = JSON.parse(readFileSync(join(root, `denial-${denial}`, 'health-check.json'), 'utf8'));
        expect(report.missingQaInvite).toBe(missingQaInvite);
        expect(JSON.parse(output.at(-1)!).missingQaInvite).toBe(missingQaInvite);
      } finally {
        playerSession = false;
        gameDenial = undefined;
      }
    },
    120_000,
  );
  // These sessions have no agent proof, so agent routes answer fresh_sign_in_required (core#2272, core#3609).
  it.each(['maker', 'owner'])('classifies exact %s denials, not other 401s', { timeout: 240_000 }, async (role) => {
    const report = async (denial: 'expected' | 'unauthenticated', code: number) => {
      [makerSession, agentDenial] = [role === 'maker', denial];
      expect(await check('android', `${role}-${denial}`, 'b1', false, role)).toBe(code);
      return JSON.parse(readFileSync(join(root, `${role}-${denial}`, 'health-check.json'), 'utf8'));
    };
    try {
      const expected = await report('expected', 0);
      expect(expected.httpErrors).toContain(`HTTP 401 ${origin}/api/v1/jobs`);
      expect(expected.actualRole).toBe(role);
      expect((await report('unauthenticated', 1)).failures).toContain(`HTTP 401 ${origin}/api/v1/jobs`);
    } finally {
      makerSession = false;
      agentDenial = undefined;
    }
  });
  it.each([
    ['player', 'iphone'],
    ['player', 'android'],
  ])(
    'records an expected %s jobs 403 on %s without failing a playable game',
    async (role, device) => {
      playerSession = true;
      try {
        const out = `${role}-${device}`;
        expect(await check(device, out, 'b1', false, role)).toBe(0);
        const report = JSON.parse(readFileSync(join(root, out, 'health-check.json'), 'utf8'));
        expect(report.httpErrors).toContain(`HTTP 403 ${origin}/api/v1/jobs`);
        expect(report.httpErrors).toContain(`HTTP 403 ${origin}/api/v1/games/g1/commands`);
        expect(report.httpErrors).toContain(`HTTP 403 ${origin}/api/v1/me/core-commands`);
        expect(report.httpErrors).toContain(`HTTP 403 ${origin}/api/v1/me/executor/thread`);
        expect(report.httpErrors).toContain(`HTTP 404 ${origin}/api/v1/games/g1/published`);
      } finally {
        playerSession = false;
      }
    },
    120_000,
  );
  it('reports a QA session on the owner leg', async () => {
    qaSession = true;
    try {
      expect(await check('android', 'qa')).toBe(0);
      const report = JSON.parse(readFileSync(join(root, 'qa', 'health-check.json'), 'utf8'));
      expect(report.actualRole).toBe('qa');
      expect(report.httpErrors).toContain(`HTTP 403 ${origin}/api/v1/games/g1/play`);
    } finally {
      qaSession = false;
    }
  }, 120_000);
  it.each(['iphone', 'android'])(
    'passes a working %s path',
    async (device) => {
      broken = false;
      const code = await check(device, device);
      const report = JSON.parse(readFileSync(join(root, device, 'health-check.json'), 'utf8'));
      expect(report.failures).toEqual([]);
      expect(readFileSync(join(root, device, 'menu.png')).length).toBeGreaterThan(0);
      expect(code).toBe(0);
    },
    120_000,
  );
  it('fails when the host menu is missing before play', async () => {
    missingMenu = true;
    try {
      expect(await check('android', 'missing-menu')).toBe(1);
      const report = JSON.parse(readFileSync(join(root, 'missing-menu', 'health-check.json'), 'utf8'));
      expect(report.failures).toContain('the host menu button is missing');
    } finally {
      missingMenu = false;
    }
  }, 120_000);
  it('fails when the initial host menu is covered', async () => {
    coveredMenu = true;
    try {
      expect(await check('android', 'covered-menu')).toBe(1);
      const report = JSON.parse(readFileSync(join(root, 'covered-menu', 'health-check.json'), 'utf8'));
      expect(report.failures).toContain('the host menu button is covered or not actionable');
    } finally {
      coveredMenu = false;
    }
  }, 120_000);
  it('fails Try again and saves a still and network evidence', async () => {
    broken = true;
    expect(await check('iphone', 'broken')).toBe(1);
    const report = JSON.parse(readFileSync(join(root, 'broken', 'health-check.json'), 'utf8'));
    expect(report.failures).toContain('the shell shows Try again');
    expect(report.network.length).toBeGreaterThan(0);
    expect(readFileSync(join(root, 'broken', 'end.png')).length).toBeGreaterThan(0);
  }, 120_000);
  // A deploy restart drops prod for seconds (#2377): a failure across one is the host's, not the game's.
  it('reports a failure across an API restart as inconclusive-host, and one without a restart as a failure', async () => {
    const apiEnv = join(root, 'env', 'api.env');
    const before = readFileSync(apiEnv, 'utf8');
    writeFileSync(apiEnv, `${before}OGM_API_PORT=${new URL(origin).port}\n`);
    broken = true;
    try {
      expect(await check('iphone', 'restart-old')).toBe(1);
      apiUptimeSec = 3;
      const output: string[] = [];
      expect(await check('iphone', 'restart', 'b1', false, 'owner', output)).toBe(75);
      const report = JSON.parse(readFileSync(join(root, 'restart', 'health-check.json'), 'utf8'));
      expect(report.failures[0]).toMatch(/^inconclusive-host: API restarted during the check \(up since \S+Z\)$/u);
      expect(report.failures).toContain('the shell shows Try again');
      expect(JSON.parse(output[0]!).verdict).toBe('inconclusive-host');
    } finally {
      broken = false;
      apiUptimeSec = 3_600;
      writeFileSync(apiEnv, before);
    }
  }, 240_000);
  it('fails missing game assets and redacts relative grant paths in its evidence', async () => {
    broken = false;
    missingAsset = true;
    try {
      expect(await check('android', 'missing')).toBe(1);
      const report = readFileSync(join(root, 'missing', 'health-check.json'), 'utf8');
      expect(report).toContain('game asset HTTP 404');
      expect(report).toContain('/d/g1/b1/<redacted>/file');
      expect(report).not.toContain('/d/g1/b1/secret/file');
      // A refused connection must read differently from a load the shell abandoned.
      expect(report).toContain('request failed (net::ERR_CONNECTION_REFUSED) http://127.0.0.1:65535/refused');
    } finally {
      missingAsset = false;
    }
  }, 120_000);
  it('fails if the tile opens an older build after a publish', async () => {
    broken = false;
    expect(await check('android', 'old-build', 'b2', true)).toBe(1);
    const report = JSON.parse(readFileSync(join(root, 'old-build', 'health-check.json'), 'utf8'));
    expect(report.failures).toContain('the tile opened a different build than the one published');
  }, 120_000);
  it('drives a drag-only host stick on iPhone', async () => {
    requireStick = true;
    dragOnly = true;
    try {
      expect(await check('iphone', 'drag-only')).toBe(0);
      const report = JSON.parse(readFileSync(join(root, 'drag-only', 'health-check.json'), 'utf8'));
      expect(report.failures).toEqual([]);
    } finally {
      requireStick = false;
      dragOnly = false;
    }
  }, 120_000);
  it('does not credit a joystick covered by another element', async () => {
    requireStick = true;
    dragOnly = true;
    coveredStick = true;
    try {
      expect(await check('iphone', 'covered-stick')).toBe(1);
    } finally {
      requireStick = false;
      dragOnly = false;
      coveredStick = false;
    }
  }, 120_000);
  it('fails when a declared mobile stick is absent', async () => {
    broken = false;
    requireStick = true;
    try {
      expect(await check('android', 'missing-stick')).toBe(1);
      const report = JSON.parse(readFileSync(join(root, 'missing-stick', 'health-check.json'), 'utf8'));
      expect(report.failures).toContain('the required mobile move stick is missing');
    } finally {
      requireStick = false;
    }
  }, 120_000);
  it('does not credit an animated game that ignores input', async () => {
    broken = false;
    animatedNoop = true;
    try {
      expect(await check('android', 'animated-noop')).toBe(1);
      const report = JSON.parse(readFileSync(join(root, 'animated-noop', 'health-check.json'), 'utf8'));
      expect(report.failures).toContain('game did not acknowledge an input-driven state change');
    } finally {
      animatedNoop = false;
    }
  }, 120_000);
  it('never sends save or lease writes to the real API', async () => {
    broken = false;
    triggerSave = true;
    saveWrites = 0;
    try {
      expect(await check('android', 'save-safety')).toBe(0);
      const report = JSON.parse(readFileSync(join(root, 'save-safety', 'health-check.json'), 'utf8'));
      expect(report.network.join('\n')).toContain('/api/v1/games/g1/saves/auto');
      expect(report.network.join('\n')).toContain('/api/v1/saves/g1/lease');
      expect(saveWrites).toBe(0);
    } finally {
      triggerSave = false;
    }
  }, 120_000);
  it('checks input and pause when a game has no input revision signal', async () => {
    noSignal = true;
    try {
      expect(await check('android', 'no-input-signal')).toBe(0);
    } finally {
      noSignal = false;
    }
  }, 120_000);
  it('taps a canvas title at its declared coordinates in WebKit', async () => {
    canvasTitle = true;
    noSignal = true;
    try {
      expect(await check('iphone', 'canvas-title')).toBe(0);
    } finally {
      canvasTitle = false;
      noSignal = false;
    }
  }, 120_000);
});
