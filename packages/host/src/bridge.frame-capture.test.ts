import { OWNED_DATA_PLAY, REPORT_PICTURE } from '@ogm/contracts/owned-data';
import { expect, it, vi } from 'vitest';

import { harness, ready } from './bridge.fixture.js';

// Every built SDK reads this capability as "capture no frames": its report ring starts a Worker every 5 s, which
// WebKit frees only on a late garbage collection, so an iPad's page grows ~100 MB a minute until it is killed.
it('tells every game not to capture frames', () => {
  const { bridge, sentHello } = harness(() => 'player');
  expect(sentHello.payload).toMatchObject({ capabilities: expect.arrayContaining([OWNED_DATA_PLAY]) });
  bridge.close();
});

it('lets a bug report ask for one picture, but never in private play', () => {
  for (const ownedData of [false, true]) {
    const { bridge, sentHello } = harness(() => 'player', { ownedData });
    expect((sentHello.payload as { capabilities: string[] }).capabilities.includes(REPORT_PICTURE)).toBe(!ownedData);
    bridge.close();
  }
});

it('keeps the host rules of ordinary play', async () => {
  const { bridge, inbound, requests } = harness(() => 'owner');
  const open = vi.fn();
  bridge.on('host.external.openURL', open);
  inbound(ready());
  await bridge.whenReady;
  inbound({ v: 1, id: 'url', t: 'host.external.openURL', payload: { url: 'https://example.org/help' } });
  expect(open).toHaveBeenCalledOnce();
  // A report still asks the game for its picture; a build from before #3977's fix answers with none.
  await expect(bridge.captureStill(0)).resolves.toBeDefined();
  expect(requests.at(-1)).toMatchObject({ t: 'capture.still', payload: { offsetMs: 0 } });
  bridge.close();
});
