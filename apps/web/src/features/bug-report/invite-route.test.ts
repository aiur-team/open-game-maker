import { expect, it } from 'vitest';

import { captureError, lastReportError } from './send';

it.each([
  ['/castle-game/join/12bc34', '/castle-game/join/…'],
  ['/join/12bc34', '/join/…'],
  ['/s/12bc34', '/s/…'],
])('leaves the code out of an error on %s', (route, kept) => {
  captureError(new Error('broken'), { route });
  expect(lastReportError()?.message).toBe(`${kept} — broken`);
});
