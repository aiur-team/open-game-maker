import { describe, it } from 'vitest';

import type { OneLeadsPlay } from '../src/manifest.js';
import { withManifest } from '../src/testkit/check.js';
import {
  lanternPath,
  lanternPathManifest,
  memoryLab,
  oneLeadsChecks,
  paperBoats,
  paperBoatsManifest,
  sessionChecks,
  sharedStepsChecks,
} from '../src/testkit/index.js';

describe('the room in memory', () => {
  for (const { name, run } of sessionChecks(memoryLab)) it(name, run);
});

describe('Lantern Path, with shared steps', () => {
  const subject = { manifest: lanternPathManifest, game: lanternPath };
  for (const { name, run } of sharedStepsChecks(subject, memoryLab)) it(name, run);
});

describe('Paper Boats, where one leads', () => {
  const subject = {
    manifest: paperBoatsManifest,
    game: paperBoats,
    facts: ({ pond }: ReturnType<typeof paperBoats>) => JSON.stringify(pond),
  };
  for (const { name, run } of oneLeadsChecks(subject, memoryLab)) it(name, run);

  const ends = withManifest(paperBoatsManifest, {
    holdSeatSeconds: 3,
    play: { ...(paperBoatsManifest.play as OneLeadsPlay), whenLeaderLeaves: 'end-match', leaderAwaySeconds: 2 },
  });
  describe('when the match ends with its leader and seats are held for a moment only', () => {
    for (const { name, run } of oneLeadsChecks({ ...subject, manifest: ends }, memoryLab)) it(name, run);
  });
});
