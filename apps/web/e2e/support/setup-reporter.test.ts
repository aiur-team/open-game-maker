import type { TestCase, TestResult, TestStep } from '@playwright/test/reporter';
import { afterEach, expect, it, vi } from 'vitest';

import SetupReporter from './setup-reporter';

afterEach(() => vi.restoreAllMocks());

it('logs the test and fixture before setup can hang', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const test = { titlePath: () => ['phone', 'menu', 'opens'] } as TestCase;
  const result = { workerIndex: 2, retry: 1 } as TestResult;
  const fixture = { category: 'fixture', title: 'context' } as TestStep;
  const reporter = new SetupReporter();

  reporter.onTestBegin(test, result);
  reporter.onStepBegin(test, result, fixture);
  reporter.onStepEnd(test, result, fixture);
  reporter.onStepBegin(test, result, { category: 'expect', title: 'assertion' } as TestStep);

  expect(log.mock.calls).toEqual([
    ['[browser] worker 2 retry 1: starting phone > menu > opens'],
    ['[browser] worker 2 retry 1: phone > menu > opens: starting context'],
    ['[browser] worker 2 retry 1: phone > menu > opens: finished context'],
  ]);
});

it('logs a slow top-level step with its source line and skips quick or nested ones', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const test = { titlePath: () => ['desktop', 'menu', 'opens'] } as TestCase;
  const result = { workerIndex: 0, retry: 0 } as TestResult;
  const slow = {
    category: 'expect',
    title: 'toBeVisible',
    duration: 4250,
    location: { file: '/repo/apps/web/e2e/menu.spec.ts', line: 12, column: 3 },
  } as TestStep;
  const reporter = new SetupReporter();

  reporter.onStepEnd(test, result, slow);
  reporter.onStepEnd(test, result, { ...slow, duration: 2999 } as TestStep);
  reporter.onStepEnd(test, result, { ...slow, parent: slow } as TestStep);

  expect(log.mock.calls).toEqual([
    ['[browser] worker 0 retry 0: desktop > menu > opens: slow step 4.3s toBeVisible (menu.spec.ts:12)'],
  ]);
});
