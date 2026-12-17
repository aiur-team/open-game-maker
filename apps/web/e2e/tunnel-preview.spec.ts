// The staging preview through Cloudflare Tunnel (#3315), in Chromium and WebKit (playwright.tunnel.config.ts).
// The preview proxy serves the tunnel hostname behind a stand-in for Access, beside the tailnet origin. Sign-in uses the
// emailed code. The game runs in a sandboxed frame on the staging games hostname, which bypasses Access: Safari keeps
// Access cookies out of sandboxed third-party frames, so the games host's own grant check is the only gate there, and a
// request without a grant must be refused.
import { createServer, type Server } from 'node:http';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';

import { expect as baseExpect, test } from '@playwright/test';

import { startDirectOriginSystem } from './support/direct-origin-system';
import { launchArgs } from './support/gpu';

const expect = baseExpect.configure({ timeout: 30_000 });

/** An HTTP CONNECT proxy that sends every *.test host to the test edge: WebKit has no host-resolver flag. */
async function startProxy(edgePort: number): Promise<Server> {
  const proxy = createServer((_request, response) => response.writeHead(405).end());
  proxy.on('connect', (request, client, head) => {
    if (!new RegExp(`^[a-z0-9.-]+\\.test:(?:${edgePort}|443)$`, 'u').test(request.url ?? '')) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const upstream = connect(edgePort, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  return proxy;
}

test.skip(({ isMobile }) => isMobile, 'One desktop browser per engine covers the tunnel origin');

test('the tunnel preview signs in with an emailed code and plays a staging game frame without Access', async ({
  playwright,
  browserName,
}) => {
  test.setTimeout(600_000);
  const stack = await startDirectOriginSystem(true, true);
  let proxy: Server | undefined;
  try {
    proxy = await startProxy(stack.edgePort);
    const browser = await playwright[browserName].launch({
      proxy: { server: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` },
      ...(browserName === 'chromium' ? { args: launchArgs() } : {}),
    });
    try {
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      });
      const page = await context.newPage();

      // Without the Access session the preview hostname shows only the Access screen.
      const gated = await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
      expect(gated?.status()).toBe(403);
      await context.addCookies([
        { name: stack.accessCookie, value: 'access-session', url: stack.appOrigin, secure: true, httpOnly: true },
      ]);

      await page.goto(`${stack.appOrigin}/all`, { waitUntil: 'domcontentloaded' });
      await expect(page).toHaveURL(/\/signin/u);
      await page.getByLabel('Email').fill('player@example.test');
      await page.getByRole('button', { name: 'Send sign-in link' }).click();
      await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
      const mail = stack.system.outbox()[0]?.text ?? '';
      // A link asked for on the tunnel opens on the tunnel; the code in the same email signs in here.
      expect(new URL(mail.match(/https?:\/\/\S+/u)?.[0] ?? 'about:blank').origin).toBe(stack.appOrigin);
      const code = mail.match(/enter this code on the sign-in screen: (\S+)/u)?.[1];
      if (!code) throw new Error('No sign-in code in the test outbox');
      await page.getByLabel('Enter code').fill(code);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(`${stack.appOrigin}/all`);
      const name = page.getByRole('heading', { name: 'Your name' });
      await expect(name).toBeVisible();
      await page.getByLabel('Name', { exact: true }).fill('Test player');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(name).toHaveCount(0);
      const session = (await context.cookies(stack.appOrigin)).find((cookie) => cookie.name.endsWith('session_token'));
      expect(session).toMatchObject({ domain: new URL(stack.appOrigin).hostname, secure: true, httpOnly: true });

      const game = await stack.publishGame();
      await page.goto(`${stack.appOrigin}/g/${game.gameId}`, { waitUntil: 'domcontentloaded' });
      const frame = page.frameLocator('.game-frame iframe');
      await expect(frame.locator('#canvas')).toHaveText('Bridge fixture', { timeout: 120_000 });
      const played = page.frames().find((candidate) => candidate.url().startsWith(stack.gamesOrigin));
      if (!played) throw new Error('The game did not start on the staging games hostname');
      expect(new URL(stack.gamesOrigin).hostname).toBe('games-staging.tunnel.test');
      expect(await played.evaluate(() => self.origin)).toBe('null');

      // The same build without a grant: public, legacy draft and header-grant URLs, and a bootstrap from elsewhere.
      const { gameId, buildId } = game;
      for (const path of [
        `/g/${gameId}/${buildId}/index.html`,
        `/d/${gameId}/${buildId}/${'a'.repeat(43)}/index.html`,
        `/h/${gameId}/${buildId}/index.html`,
      ]) {
        expect((await fetch(`${game.origin}${path}`)).status, path).toBe(404);
      }
      const bootstrap = await fetch(`${game.origin}/frame-bootstrap/${gameId}/${buildId}/index.html`, {
        method: 'POST',
        headers: { origin: 'https://elsewhere.test', 'content-type': 'application/x-www-form-urlencoded' },
        body: `proof=${'0'.repeat(32)}`,
      });
      expect(bootstrap.status).toBe(403);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise((resolve) => proxy?.close(resolve) ?? resolve(undefined));
    await stack.close();
  }
});
