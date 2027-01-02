import { createContext, runInContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

import { frameBootstrap } from '../src/frame-bootstrap.js';

const appOrigin = 'https://app.example.test';
const url = 'https://games.example.test/frame-bootstrap/game/build/index.html';
const lost = `globalThis.OGMFrameRuntime = { startFrameRuntime: () => Promise.reject(new Error('lost')) };`;
const post = () =>
  frameBootstrap(
    new Request(url, {
      method: 'POST',
      headers: { origin: appOrigin, 'content-type': 'application/x-www-form-urlencoded' },
      body: `proof=${'c'.repeat(32)}`,
    }),
    appOrigin,
    'game',
    'build',
    lost,
  );

it('tells the app at once that a start failed, and nothing when the page is left', async () => {
  for (const leaves of [false, true]) {
    const [runtime, page] = [...(await (await post()).text()).matchAll(/<script>([\s\S]*?)<\/script>/gu)];
    const parent = { postMessage: vi.fn() };
    const listeners: Record<string, (event: unknown) => void> = {};
    const tasks: (() => void)[] = [];
    const document = {
      currentScript: { remove: vi.fn() },
      createElement: () => ({ textContent: '', remove: vi.fn() }),
      head: { append: (element: { textContent: string }) => runInContext(element.textContent, context) },
    };
    const window = {
      parent,
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
      removeEventListener: vi.fn(),
    };
    const location = { href: url };
    const queueMicrotask = (task: () => void) => tasks.push(task);
    const context = createContext({ document, window, location, atob, TextDecoder, Uint8Array, URL, queueMicrotask });
    runInContext(runtime![1]!, context);
    runInContext(page![1]!, context);
    const port = { postMessage: vi.fn(), close: vi.fn() };
    const data = { type: 'ogm.asset.init' };
    listeners.message!({ isTrusted: true, source: parent, origin: appOrigin, data, ports: [port] });
    tasks.shift()!();
    if (leaves) listeners.pagehide!({ persisted: false });
    await vi.waitFor(() => expect(port.close).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done));
    expect(parent.postMessage.mock.calls).toEqual(leaves ? [] : [[{ type: 'ogm.asset.failed' }, appOrigin]]);
  }
});
