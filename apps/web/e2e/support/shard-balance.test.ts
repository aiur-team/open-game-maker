import { expect, it } from 'vitest';

import { filePatterns, shardFiles } from './shard-balance';

it('spreads spec files across shards by measured seconds, heaviest first', () => {
  const files = ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts', 'e2e/d.spec.ts', 'e2e/new.spec.ts'];
  const timings = { 'e2e/a.spec.ts': 400, 'e2e/b.spec.ts': 300, 'e2e/c.spec.ts': 100, 'e2e/d.spec.ts': 50 };

  const first = shardFiles(files, timings, { current: 1, total: 2 });
  const second = shardFiles(files, timings, { current: 2, total: 2 });

  // Untimed new.spec.ts counts as the median (300): a 400 + c 100 + d 50 = 550 against b 300 + new 300 = 600.
  expect([...first, ...second].sort()).toEqual(files);
  expect(first).toEqual(['e2e/a.spec.ts', 'e2e/c.spec.ts', 'e2e/d.spec.ts']);
  expect(second).toEqual(['e2e/b.spec.ts', 'e2e/new.spec.ts']);
});

it('leaves room in the first shard for the tests that run only there', () => {
  const files = ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts'];
  const timings = { 'e2e/a.spec.ts': 100, 'e2e/b.spec.ts': 90, 'e2e/c.spec.ts': 80 };

  expect(shardFiles(files, timings, { current: 1, total: 2 }, 180)).toEqual(['e2e/c.spec.ts']);
  expect(shardFiles(files, timings, { current: 2, total: 2 }, 180)).toEqual(['e2e/a.spec.ts', 'e2e/b.spec.ts']);
});

it('matches only the named file, not a file that ends with the same name', () => {
  const [pattern] = filePatterns(['e2e/menu.spec.ts']);
  expect(pattern!.test('/repo/apps/web/e2e/menu.spec.ts')).toBe(true);
  expect(pattern!.test('/repo/apps/web/e2e/game-menu.spec.ts')).toBe(false);
});
