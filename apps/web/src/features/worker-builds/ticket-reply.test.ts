import { expect, it } from 'vitest';
import { decodeReply, encodeReply, plainWords } from './ticket-reply';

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

it('quotes a formatted message in the words the chat shows', () => {
  expect(
    plainWords('## Swamp update\n**Done.** The ~~old~~ gate uses `load_game_state`.\n- [the build](https://a.b/c)'),
  ).toBe('Swamp update\nDone. The old gate uses load_game_state.\nthe build');
  expect(plainWords('2 * 3 is 6\n1. First - then -5')).toBe('2 * 3 is 6\n1. First - then -5');
});
