// @vitest-environment jsdom
import { beforeEach, expect, it } from 'vitest';

import { forgetUnsavedEdits } from '../../lib/unsaved-edits';
import { keptMessages } from './kept-messages';

const message = { requestId: 'r1', message: 'Paint it red', sentAt: '2026-12-26T10:00:00Z' };

beforeEach(() => localStorage.clear());

it('keeps an unconfirmed message for the next page, and drops it once confirmed', () => {
  keptMessages('u1', 'game').keep([message]);
  const next = keptMessages('u1', 'game');
  expect(next.read()).toEqual([message]);
  next.keep([]);
  expect(keptMessages('u1', 'game').read()).toEqual([]);
});

it('never shows one to another account or conversation', () => {
  keptMessages('u1', 'game').keep([message]);
  expect(keptMessages('u2', 'game').read()).toEqual([]);
  expect(keptMessages('u1', 'other').read()).toEqual([]);
});

it('leaves with the account, and is not written back by a send that ends after sign-out', () => {
  const page = keptMessages('u1', 'game');
  page.keep([message]);
  forgetUnsavedEdits();
  page.keep([message]);
  expect(keptMessages('u1', 'game').read()).toEqual([]);
});

it('keeps each message apart, so another tab does not write over it', () => {
  keptMessages('u1', 'game').keep([message]);
  keptMessages('u1', 'game').keep([{ ...message, requestId: 'r2', sentAt: '2026-12-26T10:01:00Z' }]);
  expect(
    keptMessages('u1', 'game')
      .read()
      .map(({ requestId }) => requestId),
  ).toEqual(['r1', 'r2']);
});
