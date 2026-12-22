import { vi } from 'vitest';

const actual = await vi.importActual<typeof import('../src/qa-resume-check.js')>('../src/qa-resume-check.js');

/** qa-resume-check with each limit at 1/40: a mocked browser that never closes is given up on after 200 ms, not 8 s. */
export const shortLimits: typeof actual = {
  ...actual,
  boundedResume: (operation, ms) => actual.boundedResume(operation, ms / 40),
};
