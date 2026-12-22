import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

const { jobs } = parse(readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8'));
const steps: { id?: string; if?: string; run?: string; 'continue-on-error'?: boolean }[] = jobs.pr_body.steps;
const scope = steps.find((step) => step.id === 'app_parity_scope');

it('compares the selected screens with their designs even when PR body validation fails', () => {
  expect(scope?.if).toContain('!cancelled()');
  // An explicit status check overrides implicit success(). The selector still needs a compiled CLI.
  const compile = steps.find((step) => step.run === 'pnpm --filter @ogm/gm-cli exec tsc -b');
  expect(compile?.id).toBeTruthy();
  expect(scope?.if).toContain(`steps.${compile?.id}.conclusion == 'success'`);

  expect(jobs.app_parity.needs).toBe('pr_body');
  expect(jobs.app_parity.if).toContain('!cancelled()');
  expect(jobs.app_parity.if).toContain("needs.pr_body.outputs.app_parity_screens != ''");
  expect(jobs.app_parity.if).toContain("needs.pr_body.outputs.app_parity_screens != '[]'");
  expect(jobs.required.needs).toContain('pr_body');
  expect(jobs.required.needs).toContain('app_parity');
  // Only the switch in screens.json decides whether a difference blocks (#3945).
  expect(jobs.app_parity['continue-on-error']).toBe("${{ needs.pr_body.outputs.design_mode != 'block' }}");
});

it('reserves time for the selection beyond the original ten-minute PR body deadline', () => {
  const timeout = scope?.run?.match(/\btimeout --kill-after=(\d+)s (\d+)s\b/);
  expect(timeout).toBeTruthy();
  const selectorSeconds = Number(timeout?.[1]) + Number(timeout?.[2]);
  expect(jobs.pr_body['timeout-minutes'] * 60 - 10 * 60).toBeGreaterThan(selectorSeconds);
});
