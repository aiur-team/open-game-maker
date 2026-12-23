import { expect, it } from 'vitest';

import { withoutVoiceDirections } from '../src/voice-directions.js';

it.each([
  [
    'words nobody listed, at the start and between sentences',
    "[excited] Oh, you want to see the magic happen right now? [fast] Let's dive straight in. [concerned] Are you there?",
    "Oh, you want to see the magic happen right now? Let's dive straight in. Are you there?",
  ],
  [
    'a long direction with commas and a capital',
    '[Warm, conversational tone, faint amusement] That could work.',
    'That could work.',
  ],
  [
    'a sound effect in the middle of a sentence',
    'The bridge falls [explosion] and the wave starts.',
    'The bridge falls and the wave starts.',
  ],
  ['directions in a row before the full stop', 'I like it [laughs harder] [slow].', 'I like it.'],
  ['directions that touch the words', 'Great![laughs harder] Next, the[beat]map.', 'Great! Next, the map.'],
  [
    'a direction that opens a paragraph',
    'First, the map.\n\n[slow] Then, who lives there?',
    'First, the map.\n\nThen, who lives there?',
  ],
  ['a direction cut short by an interruption', 'I can build that. [laughs har...', 'I can build that.'],
  ['a direction that never closes before the next one', 'Sure. [laughs har [slow] Here it is.', 'Sure. Here it is.'],
  ['a direction inside a direction', '[laughs [softly]] Here it is.', 'Here it is.'],
  ['nothing but a direction', '[concerned]', ''],
  ['nothing but a direction and punctuation', '[playful]...', ''],
  [
    'the mask for a secret',
    '[concerned] You read out [redacted], so change that key.',
    'You read out [redacted], so change that key.',
  ],
])('leaves the words of a spoken reply: %s', (_case, reply, words) => {
  expect(withoutVoiceDirections(reply)).toBe(words);
});
