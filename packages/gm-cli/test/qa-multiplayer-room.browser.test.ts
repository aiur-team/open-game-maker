import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { launch } from '@ogm/gm-verify';
import { expect, it, vi } from 'vitest';

import { startMultiplayerProxy } from '../src/qa-multiplayer-proxy.js';
import { PHONE_SCALE } from '../src/qa-multiplayer-record.js';
import { qaMultiplayer } from '../src/qa-multiplayer.js';
import type { MultiplayerJourney } from '../src/qa-multiplayer-types.js';

const ffmpegAvailable = ['ffmpeg', 'ffprobe'].every(
  (tool) => spawnSync(tool, ['-version'], { stdio: 'ignore' }).status === 0,
);

/** The app's room panel. A game with its own lobby doesn't get it. */
const panel = `<section role="region" aria-label="Mock Blobs room">
<ul role="list" aria-label="Players"><li>one</li><li>two</li></ul>
<button id="ready" aria-pressed="false">Ready</button><button id="start">Start</button></section>
<script>
document.querySelector('#ready').onclick = (event) => event.target.setAttribute('aria-pressed','true');
document.querySelector('#start').onclick = () => fetch('/start', {method:'POST'});
setInterval(async () => { if ((await (await fetch('/status')).text()) === 'started') document.querySelector('section').style.display='none'; }, 100);
</script>`;

const app = (
  keepInviteDialog: boolean,
  lobbyInGame: boolean,
  menuPauses: boolean,
) => `<!doctype html><link rel="icon" href="data:,"><div class="game-frame"><iframe src="/game"></iframe></div>
<button id="invite">Invite</button>${lobbyInGame ? '' : panel}
<script>
document.querySelector('#invite').onclick = async () => {
  await fetch('/api/v1/rooms/room-1/invites', {method:'POST'});
  history.replaceState(null, '', '/g/game-1?mode=play&room=room-1');
  if (${menuPauses}) {
    const menu = document.createElement('div');
    menu.style.cssText = 'position:fixed;inset:0;background:#000';
    menu.innerHTML = '<button aria-label="Resume">&#9654;</button>';
    menu.querySelector('button').onclick = () => menu.remove(); document.body.append(menu);
  }
  if (!${keepInviteDialog}) return;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label','Invite');
  dialog.innerHTML = '<strong>1234</strong><button>Close</button>';
  dialog.querySelector('button').onclick = () => dialog.remove(); document.body.append(dialog);
  dialog.showModal();
};
</script>`;

function storage(dir: string, role: string) {
  const path = join(dir, `${role}.json`);
  writeFileSync(
    path,
    JSON.stringify({
      cookies: [
        {
          name: 'qa',
          value: role,
          domain: '127.0.0.1',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    }),
  );
  return path;
}

function mediaInfo(path: string) {
  return JSON.parse(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate', '-of', 'json', path],
      {
        encoding: 'utf8',
      },
    ),
  ) as { streams: { codec_name: string; width: number; height: number }[] };
}

function delaySecondPage(browser: Awaited<ReturnType<typeof launch>>) {
  const newContext = browser.newContext.bind(browser);
  let contexts = 0;
  vi.spyOn(browser, 'newContext').mockImplementation(async (options) => {
    const context = await newContext(options);
    if (++contexts === 2) {
      const newPage = context.newPage.bind(context);
      vi.spyOn(context, 'newPage').mockImplementation(async () => {
        await delay(5_000);
        return newPage();
      });
    }
    return context;
  });
}

type Start = NonNullable<MultiplayerJourney['start']>;

type Fixture = { keepInviteDialog: boolean; lobbyInGame: boolean; menuPauses?: boolean; inviteStatus?: number };

function fixtureServer(fixture: Fixture, hits: string[]) {
  const { keepInviteDialog, lobbyInGame, menuPauses = false, inviteStatus = 201 } = fixture;
  let started = false;
  return createServer((request, response) => {
    const path = request.url ?? '';
    hits.push(`${request.method} ${path}`);
    const json = (body: object, status = 200) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (path === '/api/v1/me') {
      const role = /qa=(maker|player)/u.exec(request.headers.cookie ?? '')?.[1];
      return json({ user: { id: role, email: `qa-health-${role}@example.test` } });
    }
    if (path === '/api/v1/games/resolve/blobs') return json({ game: { id: 'game-1', title: 'Mock Blobs' } });
    if (path === '/api/v1/games/game-1') return json({ id: 'game-1', lobbyInGame });
    if (path === '/api/v1/rooms/room-1/invites')
      return json({ url: 'https://makeopen.games/join/fixture-token' }, inviteStatus);
    if (path === '/join/fixture-token')
      return response.writeHead(302, { location: '/g/game-1?mode=play&room=room-1' }).end();
    if (path === '/start') {
      started = true;
      return response.end('ok');
    }
    if (path === '/status') return response.end(started ? 'started' : 'waiting');
    if (path === '/game')
      return response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          '<canvas tabindex="0"></canvas><script>window.presses=0;document.querySelector("canvas").onkeydown=()=>window.presses++</script>',
        );
    if (path.startsWith('/g/game-1'))
      return response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(app(keepInviteDialog, lobbyInGame, menuPauses));
    return response.writeHead(404).end();
  });
}

async function exerciseRoom(fixture: Fixture, start: Start) {
  const { keepInviteDialog, inviteStatus = 201 } = fixture;
  const hits: string[] = [];
  const server = fixtureServer(fixture, hits);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const blocked = { count: 0 };
  const proxy = await startMultiplayerProxy(blocked);
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    browser = await launch(false, false, true, [
      `--proxy-server=${proxy.url}`,
      '--proxy-bypass-list=<-loopback>',
      '--disable-quic',
      '--disable-http2',
      `--force-device-scale-factor=${PHONE_SCALE}`,
    ]);
    if (keepInviteDialog) delaySecondPage(browser);
    const dir = mkdtempSync(join(tmpdir(), 'multiplayer-browser-fixture-'));
    const attack = { id: 'fixture:1:1:garbage', from: 0, to: 1 };
    const journey: MultiplayerJourney = {
      install: async () => {},
      start,
      play: async (pages) => {
        await Promise.all(
          pages.map(async (page) => {
            const frame = await (await page.locator('.game-frame iframe').elementHandle())!.contentFrame();
            await frame!.locator('canvas').focus();
            await page.keyboard.press('Space');
            expect(await frame!.evaluate(() => (window as unknown as { presses: number }).presses)).toBe(1);
          }),
        );
        await pages[0].waitForTimeout(1500);
        return { attacks: [attack, attack], ended: [true, true] };
      },
    };
    const run = qaMultiplayer([browser, browser], {
      origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      slug: 'blobs',
      roles: ['maker', 'player'],
      states: [storage(dir, 'maker'), storage(dir, 'player')],
      out: dir,
      journey,
      blocked,
      proxy: proxy.url,
      accountDomain: 'example.test',
    });
    const result = await Promise.race([
      run,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`fixture stalled: ${hits.slice(-12).join(' ')}`)), 30_000),
      ),
    ]);
    if (inviteStatus !== 201) {
      expect(result.checks).toContainEqual(
        expect.objectContaining({ ok: false, detail: 'create the room: room invite failed' }),
      );
      expect(result.stills).toEqual(['failed-room-player-1.png', 'failed-room-player-2.png']);
      for (const still of result.stills!) expect(statSync(join(result.out, still)).size).toBeGreaterThan(0);
      return;
    }
    expect(result.verdict, JSON.stringify(result.checks, null, 2)).toBe('pass');
    expect(statSync(join(result.out, 'match.mp4')).size).toBeGreaterThan(0);
    const media = mediaInfo(join(result.out, 'match.mp4'));
    expect(media.streams[0]).toMatchObject({ codec_name: 'h264', height: 720 });
    for (const player of ['player-1.webm', 'player-2.webm'])
      expect(mediaInfo(join(result.out, player)).streams[0]).toMatchObject({
        width: 780,
        height: 1688,
        avg_frame_rate: '60/1',
      });
    expect(statSync(join(result.out, 'player-1.png')).size).toBeGreaterThan(0);
    expect(readFileSync(join(result.out, 'report.json'), 'utf8')).not.toContain('fixture-token');
    expect(blocked.count).toBe(0);
  } finally {
    await browser?.close();
    await proxy.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it.skipIf(!ffmpegAvailable).each([
  { inviteDialog: 'stays open', keepInviteDialog: true, lobbyInGame: false },
  { inviteDialog: 'closes during room navigation', keepInviteDialog: false, lobbyInGame: false },
  { inviteDialog: "closes over the game's own lobby", keepInviteDialog: false, lobbyInGame: true },
  { inviteDialog: 'leaves the pause menu open', keepInviteDialog: true, lobbyInGame: false, menuPauses: true },
])(
  'runs the two-context match and records a playable clip when the invite dialog $inviteDialog (requires ffmpeg and ffprobe)',
  async (fixture) => {
    const start = vi.fn<Start>(async () => {});
    await exerciseRoom(fixture, start);
    /* The journey starts the match only where the app's panel doesn't. */
    expect(start.mock.calls.map(([, room]) => room)).toEqual(fixture.lobbyInGame ? [{ players: 2, host: true }] : []);
  },
  120_000,
);

it('says where joining a room failed and keeps a still of each browser', async () => {
  const fixture = { keepInviteDialog: false, lobbyInGame: false, inviteStatus: 500 };
  await exerciseRoom(
    fixture,
    vi.fn<Start>(async () => {}),
  );
}, 120_000);
