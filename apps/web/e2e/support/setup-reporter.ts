import type { Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';

const SLOW_STEP_MS = 3000;

/** Leave a breadcrumb before fixture setup, including when Playwright never completes the test. */
export default class SetupReporter implements Reporter {
  onTestBegin(test: TestCase, result: TestResult): void {
    console.log(
      `[browser] worker ${result.workerIndex} retry ${result.retry}: starting ${test.titlePath().join(' > ')}`,
    );
  }

  onStepBegin(test: TestCase, result: TestResult, step: TestStep): void {
    if (step.category === 'fixture') {
      console.log(
        `[browser] worker ${result.workerIndex} retry ${result.retry}: ${test.titlePath().join(' > ')}: starting ${step.title}`,
      );
    }
  }

  onStepEnd(test: TestCase, result: TestResult, step: TestStep): void {
    if (step.category === 'fixture') {
      console.log(
        `[browser] worker ${result.workerIndex} retry ${result.retry}: ${test.titlePath().join(' > ')}: finished ${step.title}`,
      );
    } else if (step.duration >= SLOW_STEP_MS && !step.parent) {
      // Where a slow test spends its time (#3027 follow-up): top-level steps only, so nested waits are not repeated.
      const where = step.location ? ` (${step.location.file.split('/').pop()}:${step.location.line})` : '';
      console.log(
        `[browser] worker ${result.workerIndex} retry ${result.retry}: ${test.titlePath().join(' > ')}: slow step ${(step.duration / 1000).toFixed(1)}s ${step.title}${where}`,
      );
    }
  }
}
