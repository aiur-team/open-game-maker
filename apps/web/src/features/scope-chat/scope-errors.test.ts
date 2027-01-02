import { describe, expect, it } from 'vitest';

import { ApiError } from '../../lib/api/client';
import { describeScopeFailure } from './scope-errors';

const resetsAt = '2027-01-02T08:00:00.000Z';
const refused = (body: object) => describeScopeFailure(new ApiError(402, { offers: ['ask_admin'], resetsAt, ...body }));

describe('describeScopeFailure', () => {
  it.each([
    [{ error: 'allowance_exceeded' }, 'Today’s allowance is used up.'],
    [{ error: 'energy_limit_reached', window: 'day' }, 'Today’s studio budget is used up.'],
    [{ error: 'energy_limit_reached', window: 'week' }, 'This week’s studio budget is used up.'],
    [{ error: 'energy_limit_reached', window: 'month' }, 'This month’s studio budget is used up.'],
    [{ error: 'energy_limit_reached', window: 'week', reason: 'weekly_user' }, 'This week’s new games are used up.'],
    [{ error: 'platform_cap_reached' }, 'The studio is at its limit for now.'],
  ])('says what a 402 %j used up and when it resets', (body, words) => {
    const failure = refused(body);
    expect(failure.status).toBe('limited');
    expect(failure.error).toMatch(new RegExp(`^${words} The limit resets .+\\.$`, 'u'));
    expect(failure.error).not.toMatch(/\$|unavailable/u);
  });

  it('keeps a 402 it does not know as a limit, not an outage', () => {
    expect(describeScopeFailure(new ApiError(402, { error: 'something_new' }))).toEqual({
      status: 'limited',
      error: 'Your allowance is used up for now.',
    });
  });

  it.each([new ApiError(404, {}), new ApiError(503, {}), new TypeError('Failed to fetch')])(
    'calls only an outage unavailable (%s)',
    (cause) => {
      expect(describeScopeFailure(cause)).toEqual({
        status: 'unavailable',
        error: 'The builder is unavailable right now. Try again later.',
      });
    },
  );
});
