import { describe, expect, it } from 'vitest';

import { parseLines } from '../../src/work/run-log.js';
import { messageWords } from '../../src/work/run-log-words.js';

const report = [
  '## **Progress** ##',
  '---',
  '- **Tests pass.**',
  '- [x] Changed `src/load_game.ts`.',
  '1. Moving to `agent:ci-wait`.',
  '2. Then human-review.',
].join('\n');
const expected = 'Progress\nTests pass.\nChanged src/load_game.ts.\nMoving to waiting for checks.\nThen needs review.';

describe('worker message words', () => {
  it('removes nested and multiline emphasis without joining lines', () => {
    expect(messageWords('**Ready to *play***\n**The build\npassed**')).toBe('Ready to play\nThe build\npassed');
  });

  it('filters tokens and host paths exposed when formatting is removed', () => {
    expect(messageWords('Result ghp_ABC**DEFGHIJKLMNOPQRST**. Path /ho**me**/fixture/notes.md')).toBe(
      'Result [hidden]. Path notes.md',
    );
  });

  it('reads Codex and Claude messages as plain words, keeping list items on their own lines', () => {
    const lines = [
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: report } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: report }] } }),
    ];
    expect(parseLines(lines, 0, 'run:test').items.map(({ text }) => text)).toEqual([expected, expected]);
  });

  it('omits internal label bookkeeping and preserves the surrounding report', () => {
    expect(
      messageWords('- The swamp was approved.\n- **Labels:** I removed `agent:*` labels.\n- It is still a test build.'),
    ).toBe('The swamp was approved.\nIt is still a test build.');
    expect(messageWords('The issue has `look:approved`.')).toBe('The issue has an approved look.');
    expect(messageWords('The task is `castle-run:todo`.')).toBe('The task is waiting to start.');
    expect(messageWords('The task is `lantern-bay:error`.')).toBe('The task is stopped due to a problem.');
    expect(messageWords('The build passed. I added `role:qa`. The demo is ready.')).toBe(
      'The build passed. The demo is ready.',
    );
  });

  it('preserves ordinary prose, identifiers, redactions and shortened paths while removing Markdown', () => {
    expect(
      messageWords(
        '**Updated** `load_game_state` in `src/__cache__.ts`. See `/tmp/private/out.log`. Token `ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`.\n' +
          'Changed ~5 files for #77 at 12:30. Visit https://example.org/game.',
      ),
    ).toBe(
      'Updated load_game_state in src/__cache__.ts. See out.log. Token [hidden].\n' +
        'Changed ~5 files for #77 at 12:30. Visit https://example.org/game.',
    );
    expect(messageWords('See [the build](https://example.org/build). Use `src/ci-wait.ts`.')).toBe(
      'See the build (https://example.org/build). Use src/ci-wait.ts.',
    );
  });
});
