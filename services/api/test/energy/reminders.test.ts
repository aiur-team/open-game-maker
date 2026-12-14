import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queueEnergyReminders } from '../../src/energy/reminders.js';
import { listNotifications } from '../../src/notify/store.js';
import { asUser, makeApp } from '../helpers.js';
import { ids, NOW, worked } from '../budget/fixture.js';

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => vi.useRealTimers());

const post = (as: string, body: unknown) => ({
  method: 'POST',
  headers: { ...asUser(as), 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const inHours = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

// Remind me on the Limit reached sheet: a creator refused at zero Minerals hears once, at the reset, with the request
// they were refused, so they can send it again.
describe('energy reminders', () => {
  it('notifies once at the reset with the saved request, and never before', async () => {
    const deps = worked();
    const { app } = await makeApp(deps);
    const at = inHours(10);
    const set = await app.request(
      '/api/v1/energy/reminders',
      post(ids.creator, { at, request: 'Make the torches warmer', url: '/g/g_1?mode=edit' }),
    );
    expect(set.status).toBe(204);

    expect(queueEnergyReminders(deps.db, deps.sqlite, new Date(Date.parse(at) - 1))).toEqual([]);
    expect(queueEnergyReminders(deps.db, deps.sqlite, new Date(at))).toMatchObject([
      {
        userId: ids.creator,
        kind: 'energy.reminder',
        body: '“Make the torches warmer” is saved',
        url: '/g/g_1?mode=edit',
      },
    ]);
    expect(queueEnergyReminders(deps.db, deps.sqlite, new Date(Date.parse(at) + 60_000))).toEqual([]);
    expect(listNotifications(deps.sqlite, ids.creator, {})).toHaveLength(1);
    expect(listNotifications(deps.sqlite, ids.other, {})).toEqual([]);
  });

  it('keeps one reminder per reset when Remind me is tapped twice, with the latest request', async () => {
    const deps = worked();
    const { app } = await makeApp(deps);
    const at = inHours(2);
    await app.request('/api/v1/energy/reminders', post(ids.creator, { at, request: 'First' }));
    await app.request('/api/v1/energy/reminders', post(ids.creator, { at, request: 'Second' }));
    expect(queueEnergyReminders(deps.db, deps.sqlite, new Date(at)).map(({ body }) => body)).toEqual([
      '“Second” is saved',
    ]);
  });

  it('refuses a reset in the past, too far ahead, or a link off the app', async () => {
    const { app } = await makeApp(worked());
    const statuses = await Promise.all(
      [
        { at: inHours(-1) },
        { at: inHours(24 * 40) },
        { at: inHours(1), url: '//evil.example/' },
        { at: inHours(1), url: 'https://evil.example/' },
      ].map(async (body) => (await app.request('/api/v1/energy/reminders', post(ids.creator, body))).status),
    );
    expect(statuses).toEqual([422, 422, 400, 400]);
  });

  it('caps how many reminders one creator can have waiting', async () => {
    const { app } = await makeApp(worked());
    const statuses: number[] = [];
    for (let hour = 1; hour <= 11; hour += 1)
      statuses.push((await app.request('/api/v1/energy/reminders', post(ids.creator, { at: inHours(hour) }))).status);
    expect(statuses).toEqual([...Array(10).fill(204), 429]);
    // Setting one already waiting again still works.
    expect((await app.request('/api/v1/energy/reminders', post(ids.creator, { at: inHours(1) }))).status).toBe(204);
  });

  it('needs a signed-in user', async () => {
    const { app } = await makeApp(worked());
    const response = await app.request('/api/v1/energy/reminders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ at: inHours(1) }),
    });
    expect(response.status).toBe(401);
  });
});
