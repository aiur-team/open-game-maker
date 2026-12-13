import { expect, it } from 'vitest';
import { passedChecks, recordChecks } from '../../src/builds/check-records.js';
import { ids, world } from './fixtures.js';

it('accepts a complete npm build and test pair, but not mixed or failed checks', () => {
  const { deps } = world();
  const gitSha = 'a'.repeat(40);
  const artifactSha256 = 'b'.repeat(64);
  const check = (names: { name: string; result: 'passed' | 'failed' }[]) => {
    const row = recordChecks(deps, ids.game, { gitSha, artifactSha256, surface: 'game', sizes: [], checks: names });
    return passedChecks(deps, row.id, ids.game, gitSha, artifactSha256);
  };
  expect(
    check([
      { name: 'npm run build', result: 'passed' },
      { name: 'npm run test', result: 'passed' },
    ]),
  ).toBe(true);
  expect(
    check([
      { name: 'npm run build', result: 'passed' },
      { name: 'pnpm run test', result: 'passed' },
    ]),
  ).toBe(false);
  expect(
    check([
      { name: 'npm run build', result: 'passed' },
      { name: 'npm run test', result: 'failed' },
    ]),
  ).toBe(false);
});
