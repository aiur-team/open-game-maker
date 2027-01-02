import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

import { dateOnly, failedTests, TWO_CLOCKS } from '../../../scripts/clock-ahead.mjs';

// Lines as `pnpm -r --aggregate-output run test` prints them; vitest repeats a failure in its summary.
const OUTPUT = [
  'services/api test:  ✓ test/health.test.ts (2 tests) 12ms',
  'services/api test:  \u001b[41m\u001b[1m FAIL \u001b[22m\u001b[49m test/prod-intake-limits.test.ts\u001b[2m > \u001b[22mlimits\u001b[2m > \u001b[22mkeeps a load time',
  'services/api test:  FAIL  test/prod-intake-limits.test.ts > limits > keeps a load time',
  'packages/db test:  FAIL  test/broken.test.ts [ test/broken.test.ts ]',
  'apps/web test:  FAIL  |unit| src/card.test.tsx > shows the day',
  'services/api test: Failed',
  'packages/policy test: Error: Worker exited unexpectedly',
  'packages/policy test: Failed',
].join('\n');
const late = { folder: 'services/api', file: 'test/prod-intake-limits.test.ts', name: 'limits > keeps a load time' };
const unloaded = { folder: 'packages/db', file: 'test/broken.test.ts', name: '' };
const crashed = { folder: 'packages/policy', file: '', name: '' };
const card = { folder: 'apps/web', file: 'src/card.test.tsx', name: 'shows the day' };

it('names each red test once, also a file that did not load and a package that only crashed', () => {
  expect(failedTests(OUTPUT)).toEqual([late, unloaded, card, crashed]);
});

it('blames the date only for a test that is green one hour ahead', () => {
  expect(dateOnly(failedTests(OUTPUT), [{ ...unloaded }, { ...crashed }])).toEqual([late, card]);
});

it('leaves out only files that exist and see two clocks', () => {
  const [file] = Object.keys(TWO_CLOCKS) as [string];
  const [, folder, test] = /^(\w+\/[\w-]+)\/(.+)$/u.exec(file)!;
  expect(dateOnly([{ folder: folder!, file: test!, name: 'x' }, late], [])).toEqual([late]);
  for (const path of Object.keys(TWO_CLOCKS))
    expect(existsSync(new URL(`../../../${path}`, import.meta.url)), path).toBe(true);
});

it('runs by itself every week and never for a pull request or the merge queue', () => {
  const workflow = parse(readFileSync(new URL('../../../.github/workflows/clock-ahead.yml', import.meta.url), 'utf8'));
  expect(Object.keys(workflow.on)).toEqual(['schedule', 'workflow_dispatch']);
  expect(workflow.jobs.tests['runs-on']).toBe('ubuntu-24.04');
});
