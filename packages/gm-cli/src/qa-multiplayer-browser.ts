import type { QaPage } from './qa-multiplayer-types.js';

/** Count errors without writing browser messages, URLs, invitation codes, or cookies to the report. */
export function countConsoleErrors(page: QaPage, errors: { count: number }): void {
  page.on('pageerror', () => {
    errors.count += 1;
  });
  page.on('console', (entry) => {
    if (entry.type() === 'error') errors.count += 1;
  });
}
