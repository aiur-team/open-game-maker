import { expect, it, vi } from 'vitest';
import { subscribeChat } from '../build-chat/stream';
import { scopeTransport } from './transport';

vi.mock('../build-chat/stream', () => ({ subscribeChat: vi.fn(() => () => undefined) }));

it('treats a new scope session greeting as live even if it precedes subscription', () => {
  const onMessage = vi.fn();
  scopeTransport.subscribe('draft:new', onMessage);
  const callback = vi.mocked(subscribeChat).mock.calls[0]![2];
  const greeting = {
    id: 'greeting',
    job_id: 'draft:new',
    actor: 'agent',
    kind: 'text',
    text: 'Hello',
    at: '2000-01-01T00:00:00Z',
  };
  callback(greeting as Parameters<typeof callback>[0], 1, false);
  expect(onMessage).toHaveBeenCalledWith(greeting, true);
});
