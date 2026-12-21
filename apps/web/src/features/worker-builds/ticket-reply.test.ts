import { expect, it } from 'vitest';
import { decodeReply, encodeReply } from './ticket-reply';

it('persists the content-addressed reply thumbnail without its signed asset pass', () => {
  const path = `/blobs/sha256/${'a'.repeat(64)}`;
  const reply = encodeReply(
    { key: 'review:door', text: 'Do the doors sit right?', image: `https://assets.example.test${path}?pass=secret` },
    'Yes',
  );
  expect(reply).not.toContain('secret');
  expect(decodeReply(reply)).toEqual({
    quote: { key: 'review:door', text: 'Do the doors sit right?', image: path },
    text: 'Yes',
  });
});
