import { Blob as NodeBlob } from 'node:buffer';
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads';
import { OWNED_DATA_RESULT } from '@ogm/contracts/owned-data';
import { receiveOwnedData } from '@gm/sdk/owned-data';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('preserves a pending private-data request while the page is in the back-forward cache', async () => {
  const script = document.createElement('script');
  script.dataset.ogmOwnedDataChallenge = 'challenge';
  script.dataset.ogmOwnedDataParent = 'https://app.example.test';
  script.dataset.ogmOwnedDataBase = 'https://games.example.test/g/game/build/';
  vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
  vi.stubGlobal('MessageChannel', NodeMessageChannel);
  vi.stubGlobal('Blob', NodeBlob);
  const originalWindow = window;
  const events = new EventTarget();
  let reply!: MessagePort;
  vi.stubGlobal('window', {
    parent: { postMessage: (_message: unknown, _origin: string, ports: MessagePort[]) => (reply = ports[0]!) },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  });
  const result = receiveOwnedData(1024);
  vi.stubGlobal('window', originalWindow);
  events.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  reply.postMessage({ type: OWNED_DATA_RESULT, files: [{ path: 'Data/g1.dat', blob: new NodeBlob(['synthetic']) }] });
  await expect(result).resolves.toMatchObject({ files: [{ path: 'Data/g1.dat' }] });
  reply.close();
});
