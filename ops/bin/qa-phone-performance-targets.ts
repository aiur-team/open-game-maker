import type { launch } from '../../packages/gm-verify/src/browser.js';

type Browser = Awaited<ReturnType<typeof launch>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
type CDPSession = Awaited<ReturnType<Browser['newBrowserCDPSession']>>;

/** Configure cross-site frame targets while paused, before their game code can write or fetch assets. */
export async function configureIsolatedTargets(cdp: CDPSession, page: Page, patterns: { urlPattern: string }[]) {
  let nextId = 0;
  const pending = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  const send = async (sessionId: string, method: string, params: object = {}) => {
    const id = ++nextId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('isolated target command timed out')), 10_000);
      pending.set(id, { resolve, reject });
    });
    try {
      await cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) });
      await result;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  };
  cdp.on('Target.receivedMessageFromTarget', (event) => {
    const message = JSON.parse(event.message) as {
      id?: number;
      error?: { message: string };
      method?: string;
      params?: { requestId: string; request: { method: string } };
    };
    if (message.id !== undefined) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry?.reject(new Error(message.error.message));
      else entry?.resolve();
    } else if (message.method === 'Fetch.requestPaused' && message.params) {
      const { requestId, request } = message.params;
      const read = ['GET', 'HEAD'].includes(request.method);
      void send(
        event.sessionId,
        read ? 'Fetch.continueRequest' : 'Fetch.failRequest',
        read ? { requestId } : { requestId, errorReason: 'BlockedByClient' },
      ).catch(() => void page.close());
    } else if (message.method === 'Target.attachedToTarget') {
      // A nested isolated target remains paused; fail closed until it can be measured safely.
      void page.close();
    }
  });
  cdp.on('Target.attachedToTarget', (event) => {
    void (async () => {
      if (event.targetInfo.type !== 'iframe') throw new Error('unexpected isolated target');
      await send(event.sessionId, 'Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: true,
        flatten: false,
      });
      await send(event.sessionId, 'Network.enable');
      await send(event.sessionId, 'Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: 1_600_000 / 8,
        uploadThroughput: 750_000 / 8,
        connectionType: 'cellular4g',
      });
      await send(event.sessionId, 'Emulation.setCPUThrottlingRate', { rate: 4 });
      await send(event.sessionId, 'Fetch.enable', { patterns });
      await send(event.sessionId, 'Runtime.runIfWaitingForDebugger');
    })().catch(() => void page.close());
  });
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
}
