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
