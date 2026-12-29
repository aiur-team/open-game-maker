import { expect, it } from 'vitest';

import { bugReportTitle } from './file-bug';

it('shortens long bug reports to about six words right away, before any worker answers', () => {
  expect(bugReportTitle('Bug: Endless walk after the café shift and then the player gets stuck forever.')).toBe(
    'Endless walk after the café shift',
  );
  expect(bugReportTitle('Door never opens. Tried twice after restarting.')).toBe('Door never opens');
  expect(bugReportTitle('   ')).toBe('Bug report');
});
