import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

describe('gm command wait', () => {
  it.each([
    { answer: 'None of these options was picked.\nDisliked Iron: Too cold', out: undefined },
    { answer: undefined, out: 'Answered without picking one option; read the answer on the decision.' },
  ])('stops waiting for an answer that picked no option: $answer', async ({ answer, out }) => {
    const root = tempDir('gm-command-wait-');
    execFileSync('git', ['init', '-q'], { cwd: root });
    const inbox = join(root, '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, 'cp_none.json'), JSON.stringify({ status: 'answered', answer }));
    expect(await gm(['command', 'wait', 'cp_none', '--timeout', '1'], { cwd: root })).toEqual({
      code: 0,
      out: [answer ?? out],
      err: [],
    });
  });

  it('prints the picked option first, then what the creator wrote', async () => {
    const root = tempDir('gm-command-wait-');
    execFileSync('git', ['init', '-q'], { cwd: root });
    const inbox = join(root, '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    const answer = 'Liked Five tiles\nThe cave is wide';
    writeFileSync(join(inbox, 'cp_words.json'), JSON.stringify({ status: 'answered', option_id: 'far', answer }));
    expect(await gm(['command', 'wait', 'cp_words', '--timeout', '1'], { cwd: root })).toEqual({
      code: 0,
      out: ['far', answer],
      err: [],
    });
  });

  it('stops with the reason when the app refused the question, and says when nothing stored it', async () => {
    const root = tempDir('gm-command-wait-');
    execFileSync('git', ['init', '-q'], { cwd: root });
    const inbox = join(root, '.gm', 'inbox', 'commands');
    mkdirSync(inbox, { recursive: true });
    writeFileSync(
      join(inbox, 'cp_no.json'),
      JSON.stringify({ status: 'refused', reason: 'The app did not store this question: no.' }),
    );
    expect(await gm(['command', 'wait', 'cp_no', '--timeout', '1'], { cwd: root })).toEqual({
      code: 1,
      out: [],
      err: ['The app did not store this question: no.'],
    });

    mkdirSync(join(root, '.gm', 'outbox'));
    writeFileSync(
      join(root, '.gm', 'outbox', 'command.jsonl'),
      `${JSON.stringify({ payload: { command_id: 'cp_lost' } })}\n`,
    );
    const lost = await gm(['command', 'wait', 'cp_lost', '--timeout', '1'], { cwd: root });
    expect(lost.code).toBe(1);
    expect(lost.err.join(' ')).toContain('has not stored question cp_lost');

    writeFileSync(join(inbox, 'cp_lost.json'), JSON.stringify({ status: 'stored' }));
    expect((await gm(['command', 'wait', 'cp_lost', '--timeout', '1'], { cwd: root })).code).toBe(3);
  }, 15_000);
});
