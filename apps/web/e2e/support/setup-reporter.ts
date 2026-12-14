import type { Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';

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
    }
  }
}
