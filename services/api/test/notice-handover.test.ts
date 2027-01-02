import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import webpush from 'web-push';

import { createApp } from '../src/app/app.js';
import { scanRoutes } from '../src/app/routes-scan.js';
import { startNoticeHandover } from '../src/notify/handover.js';
import { insertNotification, upsertSubscription } from '../src/notify/store.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { ids, reportsApp } from './reports-helpers.js';

const TOKEN = 'promotion-token-for-tests-0123456789';
const sentOk = Promise.resolve({ statusCode: 201, body: '', headers: {} });
const PROD = 'https://prod.example.test';

/** Prod with what it really mounts and the owner's phone, and a studio whose `fetch` leads there. */
async function world() {
  const { deps: prod } = await reportsApp();
  prod.config.promotionToken = TOKEN;
  const app = createApp(prod);
  await scanRoutes(app, { deps: prod, role: 'prod' });
  const { deps: studio } = await reportsApp();
  Object.assign(studio.config, { promotionToken: TOKEN, prodApiUrl: PROD, identitySource: 'prod' });
  const net = { down: false, answers: [] as unknown[] };
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe(PROD);
    const answer = net.down ? new Response('', { status: 503 }) : app.request(url.pathname, init);
    net.answers.push(answer);
    return answer;
  });
  const push = vi.spyOn(webpush, 'sendNotification').mockReturnValue(sentOk);
  const phone = { endpoint: 'https://push.example.test/phone', keys: { p256dh: 'key', auth: 'auth' } };
  const registered = await app.request('/api/v1/push/subscriptions', {
    method: 'POST',
    headers: { ...asUser(ids.owner), 'content-type': 'application/json' },
    body: JSON.stringify(phone),
  });
  expect(registered.status).toBe(201);
  /* One look of a studio that has just started. */
  const look = async () => {
    startNoticeHandover(studio, 60_000).stop();
    await Promise.all(net.answers);
    /* The studio reads the answer. */
    await new Promise((done) => setTimeout(done, 20));
  };
  const told = () => push.mock.calls.map(([, payload]) => (JSON.parse(payload as string) as { title: string }).title);
  return { prod, app, studio, net, push, look, told };
}

const playable = {
  userId: ids.owner,
  kind: 'build.done' as const,
  title: 'Your game is playable',
  body: 'Lantern Cave',
  url: `/play/${ids.game}`,
  data: { firstPlayableGameId: ids.game, deliveryPending: 0 },
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("tells a phone registered on production of the studio's notice, once, also after a restart", async () => {
  const { app, studio, net, push, look, told } = await world();
  const { id } = insertNotification(studio.sqlite, playable);
  net.down = true;
  await look();
  expect(studio.lines).toContainEqual({ event: 'notices_not_handed_over', reason: 'prod answered 503' });
  net.down = false;
  await look();
  await look();
  expect(told()).toEqual(['Your game is playable']);
  expect(push.mock.calls[0]![0]).toMatchObject({ endpoint: 'https://push.example.test/phone' });
  expect(JSON.parse(push.mock.calls[0]![1] as string)).toMatchObject({ id, url: `/play/${ids.game}` });
  const inbox = await app.request('/api/v1/notifications', { headers: asUser(ids.owner) });
  expect(await inbox.json()).toMatchObject([{ id, title: 'Your game is playable', readAt: null }]);
});

it('sends it again while the phone cannot be reached, and not after that', async () => {
  const { prod, studio, push, look, told } = await world();
  insertNotification(studio.sqlite, playable);
  /* Longer than the five failures after which a phone counts as gone. */
  const busy = () => Promise.reject(Object.assign(new Error('busy'), { statusCode: 503 }));
  for (let pass = 0; pass < 7; pass++) push.mockImplementationOnce(busy);
  for (let pass = 0; pass < 9; pass++) await look();
  expect(told()).toHaveLength(8);

  /* One phone that can't be reached does not make the other one ring again and again. */
  const second = { endpoint: 'https://push.example.test/second', keys: { p256dh: 'key', auth: 'auth' } };
  upsertSubscription(prod.sqlite, ids.owner, second);
  push.mockClear().mockImplementation((phone) => (phone.endpoint === second.endpoint ? busy() : sentOk));
  insertNotification(studio.sqlite, { ...playable, title: 'Another' });
  for (let pass = 0; pass < 3; pass++) await look();
  expect(told()).toEqual(['Another', 'Another']);
});

it('hands over only what may reach a phone', async () => {
  const { prod, studio, look, told } = await world();
  const ready = { userId: ids.owner, kind: 'review.ready' as const, title: 'Reviews are ready', body: 'New' };
  const notice = (input: Parameters<typeof insertNotification>[1], now = new Date()) =>
    insertNotification(studio.sqlite, input, { now });
  notice({ ...ready, data: { items: '[{}]', deliveryPending: 0 } });
  notice({ userId: ids.owner, kind: 'energy.reminder', title: 'Agents are back', body: 'Saved' });
  /* Still being checked, answered meanwhile, read, no news any more, every other kind, and somebody prod does not know. */
  notice({ ...ready, title: 'pending', data: { items: '[{}]', deliveryPending: 1 } });
  notice({ ...ready, title: 'answered', data: { items: '[]', deliveryPending: 0 } });
  notice({ ...playable, title: 'read', readAt: new Date().toISOString() });
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000);
  notice({ ...playable, title: 'old' }, hoursAgo(25));
  notice({ ...ready, title: 'maybe answered', data: { items: '[{}]', deliveryPending: 0 } }, hoursAgo(2));
  /* Old, and sure only now. */
  notice({ ...playable, data: { ...playable.data, toldAt: new Date().toISOString() } }, hoursAgo(40));
  /* Neither stops the others. */
  const broken = notice({ ...playable, title: 'broken' });
  const long = notice({ ...playable, title: 'long' });
  const change = studio.db.update(schema.notifications);
  change.set({ dataJson: '{' }).where(eq(schema.notifications.id, broken.id)).run();
  change
    .set({ title: 'x'.repeat(121) })
    .where(eq(schema.notifications.id, long.id))
    .run();
  notice({ ...playable, title: 'any build', data: { jobId: 'j' } });
  notice({ ...ready, kind: 'review.reminder', title: 'nudge' });
  notice({ ...ready, kind: 'executor.notify', title: 'agents' });
  notice({ ...playable, title: 'nobody', userId: 'u_00000000-0000-4000-8000-00000000dead' });
  await look();
  expect(told().sort()).toEqual(['Agents are back', 'Reviews are ready', 'Your game is playable']);
  expect(prod.db.select().from(schema.notifications).all()).toHaveLength(3);
});

it('takes notices only from the studio, and sends none while the studio owns the accounts', async () => {
  const { app, studio, look, told } = await world();
  const post = (headers: Record<string, string>) =>
    app.request('/internal/sync/notices', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ notices: [] }),
    });
  expect((await post({})).status).toBe(401);
  expect((await post({ authorization: `Bearer ${INTERNAL_TOKEN}` })).status).toBe(401);
  expect((await post({ authorization: `Bearer ${TOKEN}` })).status).toBe(200);
  insertNotification(studio.sqlite, playable);
  delete studio.config.identitySource;
  await look();
  expect(told()).toEqual([]);
});
