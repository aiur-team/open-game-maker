import { expect, it, vi } from 'vitest';

import { SdkHostApi } from './host-api.js';

it('sends external-game requests through the validated host bridge', () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  host.external.openURL('https://example.org/help');
  host.external.openURL('javascript:alert(1)');
  host.external.textInput({ enabled: true, rect: { x: 1, y: 2, width: 3, height: 4 } });
  expect(send.mock.calls).toEqual([
    ['host.external.openURL', { url: 'https://example.org/help' }],
    ['host.external.textInput', { enabled: true, rect: { x: 1, y: 2, width: 3, height: 4 } }],
  ]);
  host.dispose();
});
