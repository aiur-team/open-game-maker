// @vitest-environment node

import { expect, it } from 'vitest';

import { summarizeTimings } from './shard-timings.mjs';

it('averages unlabelled logs as separate runs and sums shards that share a run label', () => {
  const logs: Record<string, string> = {
    'a.log': '  ✓ 1 [desktop] › e2e/menu.spec.ts:1:2 › menu (6s)',
    'b.log': '  ✓ 1 [phone] › e2e/menu.spec.ts:1:2 › menu (10000ms)',
  };
  const readLog = (file: string) => logs[file]!;

  expect(summarizeTimings(['a.log', 'b.log'], readLog)).toEqual({ 'e2e/menu.spec.ts': 8 });
  expect(summarizeTimings(['run:grouped', 'a.log', 'b.log', 'run:separate', 'a.log'], readLog)).toEqual({
    'e2e/menu.spec.ts': 11,
  });
});
