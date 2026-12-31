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
const expected = [
  '## **Progress** ##',
  '---',
  '- **Tests pass.**',
  '- [x] Changed `src/load_game.ts`.',
  '1. Moving to waiting for checks.',
  '2. Then needs review.',
].join('\n');

describe('worker message words', () => {
  it('keeps headings, emphasis, lists, quotes, tables and links for the chat to format', () => {
    const text =
      '# Result\n\n**Ready to *play***\n**The build\npassed**\n\n> Jump `higher`\n\n- one\n  - two\n\n' +
      '| Door | Damage |\n| --- | --- |\n| Iron | 12 |\n\nSee [the build](https://example.org/build).';
    expect(messageWords(text)).toBe(text);
  });

  it('filters tokens and host paths exposed when formatting is removed', () => {
    expect(messageWords('Result ghp_ABC**DEFGHIJKLMNOPQRST**. Path /ho**me**/fixture/notes.md')).toBe(
      'Result [hidden]. Path notes.md',
    );
    expect(messageWords('Use ghp\\_ABCDEFGHIJKLMNOPQRST now')).toBe('Use [hidden] now');
    expect(messageWords(`Use oga1.agt_01JF0000000000000000000000.${'Ab-_'.repeat(11)} now`)).toBe('Use [hidden] now');
    expect(messageWords('**All good.**\n\n- **Password:** hunter2 works')).toBe(
      '**All good.**\n\n- **Password:** [hidden] works',
    );
    expect(messageWords('[log](file:///home/planted/a.txt) and [x](https://box.tail1.ts.net/y)')).not.toMatch(
      /planted|ts\.net/,
    );
  });

  it('reads Codex and Claude messages in plain words with their Markdown kept', () => {
    const lines = [
      JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: report } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: report }] } }),
    ];
    expect(parseLines(lines, 0, 'run:test').items.map(({ text }) => text)).toEqual([expected, expected]);
  });

  it('omits internal label bookkeeping and preserves the surrounding report', () => {
    expect(
      messageWords('- The swamp was approved.\n- **Labels:** I removed `agent:*` labels.\n- It is still a test build.'),
    ).toBe('- The swamp was approved.\n- It is still a test build.');
    expect(messageWords('| **Task** | `agent:ci-wait` |')).toBe('| Task | waiting for checks |');
    expect(messageWords('- **I added `role:qa`. The demo is ready.**')).toBe('- The demo is ready.');
    expect(messageWords('The issue has `look:approved`.')).toBe('The issue has an approved look.');
    expect(messageWords('The task is `castle-run:todo`.')).toBe('The task is waiting to start.');
    expect(messageWords('The task is `lantern-bay:error`.')).toBe('The task is stopped due to a problem.');
    expect(messageWords('The build passed. I added `role:qa`. The demo is ready.')).toBe(
      'The build passed. The demo is ready.',
    );
  });

  it('preserves ordinary prose, identifiers, redactions and shortened paths inside Markdown', () => {
    expect(
      messageWords(
        '**Updated** `load_game_state` in `src/__cache__.ts`. See `/tmp/private/out.log`. Token `ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789`.\n' +
          'Changed ~5 files for #77 at 12:30. Visit https://example.org/game.',
      ),
    ).toBe(
      '**Updated** `load_game_state` in `src/__cache__.ts`. See `out.log`. Token `[hidden]`.\n' +
        'Changed ~5 files for #77 at 12:30. Visit https://example.org/game.',
    );
    expect(messageWords('See [the build](https://example.org/build). Use `src/ci-wait.ts`.')).toBe(
      'See [the build](https://example.org/build). Use `src/ci-wait.ts`.',
    );
  });
});
