import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { checkLadder } from './check-ladder.js';

const BLOBS = readFileSync(new URL('../references/examples/blobs-ladder.md', import.meta.url), 'utf8');

/* #4677: a planned ticket names its area; the roles beside it are hints. */
it('takes an area beside the role hints, but not an unknown one', () => {
  const withArea = (area: string) => checkLadder(BLOBS.replace('| game:blobs, role:ui |', `| game:blobs, ${area}, role:ui |`));
  expect(withArea('area:look')).toEqual([]);
  expect(withArea('area:kitchen')).not.toEqual([]);
});
