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
});
