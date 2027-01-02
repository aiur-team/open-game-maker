import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import type { GameRow } from '../../src/games/games.js';
import { playCheck } from '../../src/review-rounds/nobody-plays.js';

const game = { id: 'g_1', slug: 'demo' } as GameRow;

// The host's release script asks the same program, so its exit codes are the one answer both get (#5324).
it.each([
  ['0', 'nobody'],
  ['75', 'somebody'],
  ['1', 'unknown'],
])('reads exit %s of the host program as %s', async (code, answer) => {
  const program = join(mkdtempSync(join(tmpdir(), 'ogm-plays-')), 'plays');
  writeFileSync(program, `#!/bin/sh\n[ "$1 $2" = "g_1 demo" ] && exit ${code}\nexit 9\n`, { mode: 0o755 });
  expect(await playCheck(program)(game)).toBe(answer);
});

it('cannot tell without a program, or with one that is not there', async () => {
  expect(await playCheck()(game)).toBe('unknown');
  expect(await playCheck('/nowhere/plays')(game)).toBe('unknown');
});
