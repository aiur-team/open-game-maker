import { execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launch } from '@ogm/gm-verify';
import { expect, it } from 'vitest';

import { startMultiplayerProxy } from '../src/qa-multiplayer-proxy.js';
import { qaMultiplayer } from '../src/qa-multiplayer.js';
import type { MultiplayerJourney } from '../src/qa-multiplayer-types.js';

const app = `<!doctype html><div class="game-frame"><iframe src="/game"></iframe></div>
<button id="invite">Invite</button><section role="region" aria-label="Mock Blobs room">
<ul role="list" aria-label="Players"><li>one</li><li>two</li></ul>
<button id="ready" aria-pressed="false">Ready</button><button id="start">Start</button></section>
<script>
document.querySelector('#invite').onclick = async () => {
  await fetch('/api/v1/rooms/room-1/invites', {method:'POST'});
  history.replaceState(null, '', '/g/game-1?mode=play&room=room-1');
  const dialog = document.createElement('div');
  dialog.setAttribute('role','dialog'); dialog.setAttribute('aria-label','Invite');
  dialog.innerHTML = '<strong>1234</strong><button>Close</button>';
  dialog.querySelector('button').onclick = () => dialog.remove(); document.body.append(dialog);
};
document.querySelector('#ready').onclick = (event) => event.target.setAttribute('aria-pressed','true');
document.querySelector('#start').onclick = () => fetch('/start', {method:'POST'});
setInterval(async () => { if ((await (await fetch('/status')).text()) === 'started') document.querySelector('section').style.display='none'; }, 100);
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
    execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', path], {
      encoding: 'utf8',
    }),
  ) as { streams: { codec_name: string; width: number; height: number }[] };
}

it('runs the real two-context room flow and produces a playable side-by-side clip', async () => {
  let started = false;
  const hits: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    hits.push(`${request.method} ${path}`);
    const json = (body: object, status = 200) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (path === '/api/v1/me') {
      const role = /qa=(maker|player)/u.exec(request.headers.cookie ?? '')?.[1];
      return json({ user: { id: role, email: `qa-health-${role}@example.test` } });
    }
    if (path === '/api/v1/games/resolve/blobs') return json({ game: { id: 'game-1', title: 'Mock Blobs' } });
    if (path === '/api/v1/rooms/room-1/invites') return json({ url: 'https://makeopen.games/join/fixture-token' }, 201);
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
    if (path.startsWith('/g/game-1')) return response.writeHead(200, { 'content-type': 'text/html' }).end(app);
    return response.writeHead(404).end();
  });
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
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'multiplayer-browser-fixture-'));
    const attack = { id: 'fixture:1:1:garbage', from: 0, to: 1 };
    const journey: MultiplayerJourney = {
      install: async () => {},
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
    const run = qaMultiplayer(browser, {
      origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      slug: 'blobs',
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
        setTimeout(() => reject(new Error(`fixture stalled: ${hits.slice(-12).join(' ')}`)), 15_000),
      ),
    ]);
    const tools = Object.fromEntries(
      ['ffmpeg', 'ffprobe'].map((tool) => [tool, spawnSync(tool, ['-version'], { stdio: 'ignore' }).status === 0]),
    );
    expect(result.verdict, JSON.stringify({ checks: result.checks, tools }, null, 2)).toBe('pass');
    expect(statSync(join(result.out, 'match.mp4')).size).toBeGreaterThan(0);
    const media = mediaInfo(join(result.out, 'match.mp4'));
    expect(media.streams[0]).toMatchObject({ codec_name: 'h264', width: 1920, height: 720 });
    expect(statSync(join(result.out, 'player-1.png')).size).toBeGreaterThan(0);
    expect(readFileSync(join(result.out, 'report.json'), 'utf8')).not.toContain('fixture-token');
    expect(blocked.count).toBe(0);
  } finally {
    await browser?.close();
    await proxy.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 120_000);
