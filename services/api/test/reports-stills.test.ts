import { GameCommand, type ReportApproval } from '@ogm/contracts';
import { expect, it } from 'vitest';
import sharp from 'sharp';

import { asUser } from './helpers.js';
import { BUILD_HASH, ids, reportsApp } from './reports-helpers.js';

// Kevin 12-18: "i expect bug reports to include 4 screenshots" (#3646).
const LABELS = ['Now', '−5 s', '−10 s', '−15 s'];
const hint = { gameId: ids.game, buildHash: BUILD_HASH, text: 'The jump is too slow' };

async function still(red: number) {
  const bytes = await sharp({ create: { width: 39, height: 84, channels: 3, background: { r: red, g: 0, b: 0 } } })
    .webp({ lossless: true })
    .toBuffer();
  return { bytes, image: `data:image/webp;base64,${bytes.toString('base64')}` };
}

async function setup() {
  const env = await reportsApp();
  const card = async () => {
    const response = await env.app.request(`/api/v1/games/${ids.game}/commands`, { headers: asUser(ids.owner) });
    const { commands } = (await response.json()) as { commands: unknown[] };
    expect(commands).toHaveLength(1);
    return GameCommand.parse(commands[0]).report as ReportApproval;
  };
  const open = (url: string, user?: string) =>
    env.app.request(new URL(url).pathname, user ? { headers: asUser(user) } : {});
  return { ...env, card, open };
}

it('shows the owner every stored still, newest first, and serves each one full size', async () => {
  const { post, card, open } = await setup();
  const stills = await Promise.all([10, 80, 160, 240].map(still));
  const captures = LABELS.map((label, index) => ({ label, image: stills[index]!.image }));
  const response = await post({ ...hint, captures });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ capturesStored: 4 });

  const { screenshots } = await card();
  expect(screenshots!.map(({ label }) => label)).toEqual(['now', '−5 s', '−10 s', '−15 s']);
  for (const [index, shot] of screenshots!.entries()) {
    expect(shot).toMatchObject({ kind: 'image', width: 39, height: 84 });
    const served = await open(shot.url, ids.owner);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/webp');
    expect(served.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await served.arrayBuffer()).equals(stills[index]!.bytes)).toBe(true);
  }
});

it('opens a still only for a signed-in viewer of the report', async () => {
  const { post, card, open } = await setup();
  const { image } = await still(10);
  await post({ ...hint, captures: LABELS.map((label) => ({ label, image })) });
  for (const { url } of (await card()).screenshots!) {
    expect((await open(url)).status).toBe(401);
    expect((await open(url, ids.player)).status).toBe(403);
    expect((await open(url, ids.outsider)).status).toBe(403);
    expect((await open(url, ids.admin)).status).toBe(200);
  }
});

it('answers 404 for a still the report does not have', async () => {
  const { post, open } = await setup();
  const { image } = await still(10);
  const { reportId } = (await (await post({ ...hint, captures: [{ label: 'Now', image }] })).json()) as {
    reportId: string;
  };
  const status = async (index: string) =>
    (await open(`http://api.test/api/v1/reports/${reportId}/stills/${index}`, ids.owner)).status;
  expect(await status('0')).toBe(200);
  for (const index of ['1', '-1', 'length', 'x']) expect(await status(index)).toBe(404);
  expect((await open('http://api.test/api/v1/reports/r_missing/stills/0', ids.owner)).status).toBe(404);
});

it('skips an unreadable still without shifting the links of the others', async () => {
  const { post, card, open } = await setup();
  const [first, last] = await Promise.all([still(10), still(240)]);
  const captures = [
    { label: 'Now', image: first.image },
    { label: '−5 s', image: 'data:image/webp;base64,YWJj' },
    { label: '−10 s', image: last.image },
  ];
  await post({ ...hint, captures });
  const { screenshots } = await card();
  expect(screenshots!.map(({ label }) => label)).toEqual(['now', '−10 s']);
  const served = await open(screenshots![1]!.url, ids.owner);
  expect(Buffer.from(await served.arrayBuffer()).equals(last.bytes)).toBe(true);
});

it('keeps the card for a report with one still, only a screenshot, or neither', async () => {
  const captured = await setup();
  await captured.post({ ...hint, captures: [{ label: 'Now', image: (await still(10)).image }] });
  expect((await captured.card()).screenshots!.map(({ label }) => label)).toEqual(['now']);

  const one = await setup();
  await one.post({ ...hint, screenshot: (await still(10)).image });
  const single = await one.card();
  expect(single.screenshot).toMatchObject({ width: 39, height: 84 });
  expect(single).not.toHaveProperty('screenshots');

  const none = await setup();
  await none.post(hint);
  const empty = await none.card();
  expect(empty).not.toHaveProperty('screenshot');
  expect(empty).not.toHaveProperty('screenshots');
});

it('accepts four stills at the largest size the bridge allows', async () => {
  const { post } = await setup();
  const prefix = 'data:image/webp;base64,';
  const image = prefix + 'A'.repeat(3_145_728 - prefix.length);
  const response = await post({ ...hint, captures: LABELS.map((label) => ({ label, image })) });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ capturesStored: 4 });
});
