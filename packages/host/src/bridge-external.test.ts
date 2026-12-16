import { expect, it, vi } from 'vitest';

import { harness } from './bridge.fixture.js';

it('delivers valid external requests and rejects script URLs', () => {
  const { bridge, inbound } = harness(() => 'owner');
  const open = vi.fn();
  const text = vi.fn();
  bridge.on('host.external.openURL', open);
  bridge.on('host.external.textInput', text);
  inbound({ v: 1, id: 'url', t: 'host.external.openURL', payload: { url: 'https://example.org/help' } });
  inbound({ v: 1, id: 'bad', t: 'host.external.openURL', payload: { url: 'javascript:alert(1)' } });
  inbound({
    v: 1,
    id: 'text',
    t: 'host.external.textInput',
    payload: {
      enabled: true,
      rect: { x: 1, y: 2, width: 3, height: 4 },
    },
  });
  expect(open).toHaveBeenCalledExactlyOnceWith({ url: 'https://example.org/help' });
  expect(text).toHaveBeenCalledExactlyOnceWith({ enabled: true, rect: { x: 1, y: 2, width: 3, height: 4 } });
  bridge.close();
});

it('does not forward external requests from owned-data frames', () => {
  const { bridge, inbound } = harness(() => 'owner', { ownedData: true });
  const open = vi.fn();
  const text = vi.fn();
  bridge.on('host.external.openURL', open);
  bridge.on('host.external.textInput', text);
  inbound({ v: 1, id: 'url', t: 'host.external.openURL', payload: { url: 'https://example.org/help' } });
  inbound({
    v: 1,
    id: 'text',
    t: 'host.external.textInput',
    payload: { enabled: true, rect: { x: 1, y: 2, width: 3, height: 4 } },
  });
  expect(open).not.toHaveBeenCalled();
  expect(text).not.toHaveBeenCalled();
  bridge.close();
});
