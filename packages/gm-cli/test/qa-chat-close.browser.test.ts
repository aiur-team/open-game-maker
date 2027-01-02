import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { launch } from '@ogm/gm-verify';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { chatWriteGuard, protectPreview } from '../src/qa-chat-e2e.js';

const NOTE = '/api/v1/telemetry/client-events';
const target = { surface: 'executor' } as const;
let browser: Awaited<ReturnType<typeof launch>>;

beforeAll(async () => {
  // eslint-disable-next-line no-restricted-properties
  browser = await launch(process.env.GM_VERIFY_SOFTWARE_GL === '1');
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

/** A guarded page whose server never answers a write, or drops it. */
async function guarded(run: (check: Awaited<ReturnType<typeof open>>) => Promise<void>, drop = false) {
  const check = await open(drop);
  try {
    await run(check);
  } finally {
    await check.stop();
  }
}

async function open(drop: boolean) {
  let arrived!: () => void;
  const held = new Promise<void>((resolve) => (arrived = resolve));
  const server = createServer((request, response) => {
    if (request.method === 'GET') return void response.writeHead(200, { 'content-type': 'text/html' }).end('<p>App');
    arrived();
    if (drop) request.socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext();
  const guard = chatWriteGuard(origin, target, 'Hello', 'a'.repeat(40));
  const close = await protectPreview(context, { origin, target }, guard);
  const page = await context.newPage();
  await page.goto(origin);
  return {
    context,
    close,
    held,
    blocked: () => [...guard.blocked],
    /** The app's write; resolves once the page has lost it, which a closed page never reports. */
    post: (path: string) =>
      page.evaluate((url) => fetch(url, { method: 'POST', body: '{}' }).then(String, String), path).catch(String),
    async stop() {
      await context.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

it('does not call a note blocked that the check cuts off by closing the browser', () =>
  guarded(async ({ post, held, close, blocked }) => {
    const sent = post(NOTE);
    await held;
    await close();
    await sent;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(blocked()).toEqual([]);
  }));

it('still reports a write it refuses while it closes the browser', () =>
  guarded(async ({ post, context, close, blocked }) => {
    const closeContext = context.close.bind(context);
    context.close = async () => {
      await post('/api/v1/jobs');
      await closeContext();
    };
    await close();
    context.close = closeContext;
    expect(blocked()).toEqual(['POST /api/v1/jobs']);
  }));

it('still reports an allowed note that fails while the page is open', () =>
  guarded(async ({ post, blocked }) => {
    await post(NOTE);
    expect(blocked()).toEqual([`POST ${NOTE}`]);
  }, true));
