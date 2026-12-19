import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { launch } from '@ogm/gm-verify';
import { expect, it } from 'vitest';
import { captureApp } from '../src/look/parity-app-live.js';

it('captures an app that loads the Tasks feed from the offline fixture', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`
      <header class="new-game-head">Genre</header>
      <button aria-pressed="false">Adventure</button>
      <button aria-pressed="false">RPG</button>
      <script>
        document.querySelectorAll('button').forEach(button => {
          button.onclick = () => button.setAttribute('aria-pressed', 'true');
        });
        fetch('/api/v1/me/tasks?fixture=1').then(response => response.json()).then(page => {
          if (!Array.isArray(page.tasks) || page.tasks.length !== 0 || page.incomplete !== false) {
            throw new Error('invalid Tasks feed');
          }
        });
      </script>
    `);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await launch(true, true);
  try {
    const port = (server.address() as AddressInfo).port;
    const result = await captureApp(browser, `http://127.0.0.1:${port}/new`, 390, 844, 'new-game', {}, 0, []);
    expect(result.errors).toEqual([]);
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
