import { describe, it } from 'vitest';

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
});
