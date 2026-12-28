/** Playwright's error for a tap whose element left the page before it landed. */
export const detachedTap = () =>
  Object.assign(new Error('locator.tap: Timeout exceeded.\n  - element was detached from the DOM, retrying'), {
    name: 'TimeoutError',
  });
