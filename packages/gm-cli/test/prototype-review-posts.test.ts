import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewSubmission } from '@ogm/contracts';

import { postPrototypeReview, retryPrototypeReviews } from '../src/prototype-review-posts.js';

const homes: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

it('persists a failed post and delivers the same round when the API restarts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-17T00:00:00Z'));
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-outbox-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '2880',
    sourceTickets: ['2880'],
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const dest = {
    api: `http://127.0.0.1:${port}`,
    token: 'private-test-token',
    request: async (url: string, init: RequestInit) => {
      const response = await fetch(url, init);
      return { status: response.status, body: await response.text() };
    },
  };
  const result = await postPrototypeReview(home, 'test-game', submission, dest);
  expect(result.result).toMatchObject({ state: 'failed', status: 0 });
  expect(result.queued).toBe(true);
  const dir = join(home, '.local/state/ogm/prototype-review-posts');
  const path = join(dir, `${submission.id}.json`);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readFileSync(path, 'utf8')).not.toContain(dest.token);

  const received: unknown[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      received.push(JSON.parse(body));
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: submission.id, state: 'posted' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  servers.push(server);
  expect(await retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 0, pending: 1 });
  vi.setSystemTime(Date.now() + 60_001);
  vi.resetModules();
  const restarted = await import('../src/prototype-review-posts.js');
  expect(await restarted.retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 1, pending: 0 });
  expect(received).toEqual([submission]);
  expect(readdirSync(dir)).toEqual([]);
});

it('replays to the originally authorized local API when the sweep uses another port', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-destination-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  await postPrototypeReview(home, 'game', submission, {
    api: 'http://localhost:4301',
    token: 'private-test-token',
    request: async () => {
      throw new Error('API stopped');
    },
  });
  vi.setSystemTime(Date.now() + 60_001);
  const received: string[] = [];
  const result = await retryPrototypeReviews(
    home,
    {
      api: 'http://127.0.0.1:4300',
      token: 'private-test-token',
      request: async (url) => {
        received.push(url);
        return { status: 201, body: JSON.stringify({ id: submission.id }) };
      },
    },
    () => {},
  );
  expect(result).toEqual({ accepted: 1, pending: 0 });
  expect(received).toEqual(['http://localhost:4301/internal/operator/games/game/prototype-reviews']);
});

it('never sends the internal token to a destination altered in the queue', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-tamper-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  const dest = { api: 'http://127.0.0.1:4300', token: 'private-test-token', request: vi.fn().mockRejectedValue(0) };
  await postPrototypeReview(home, 'game', submission, dest);
  const file = join(home, '.local/state/ogm/prototype-review-posts', `${submission.id}.json`);
  const queued = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...queued, api: 'http://127.0.0.1:9999' }));
  vi.setSystemTime(Date.now() + 60_001);
  dest.request.mockClear();
  expect(await retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 0, pending: 1 });
  expect(dest.request).not.toHaveBeenCalled();
});

it('keeps an accepted hold queued until a review round is actually recorded', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-held-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce({ status: 202, body: JSON.stringify({ state: 'waiting', reason: 'phone play pending' }) })
    .mockResolvedValueOnce({ status: 202, body: JSON.stringify({ state: 'waiting', reason: 'phone play pending' }) })
    .mockResolvedValueOnce({ status: 201, body: JSON.stringify({ id: submission.id }) });
  const dest = { api: 'http://127.0.0.1:4300', token: 'private-test-token', request };
  expect(await postPrototypeReview(home, 'game', submission, dest)).toMatchObject({
    result: { state: 'waiting' },
    queued: true,
  });
  vi.setSystemTime(Date.now() + 60_001);
  expect(await retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 0, pending: 1 });
  vi.setSystemTime(Date.now() + 120_001);
  expect(await retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 1, pending: 0 });
});

it('retries with the rotated token and accepts an existing round after a lost response', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-token-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  await postPrototypeReview(home, 'game', submission, {
    api: 'http://127.0.0.1:4300',
    token: 'old-token',
    request: async () => {
      throw new Error('connection lost');
    },
  });
  vi.setSystemTime(Date.now() + 60_001);
  const request = vi
    .fn()
    .mockResolvedValue({ status: 200, body: JSON.stringify({ id: submission.id, state: 'existing' }) });
  expect(
    await retryPrototypeReviews(home, { api: 'http://127.0.0.1:4300', token: 'new-token', request }, () => {}),
  ).toEqual({ accepted: 1, pending: 0 });
  expect(request.mock.calls[0]?.[1].headers['x-ogm-internal']).toBe('new-token');
  expect(statSync(join(home, '.config/ogm/env/review-outbox.env')).mode & 0o777).toBe(0o600);
});

it('archives a held post only after the API confirms its exact build was rejected', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-rejected-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  let confirm = false;
  let first = true;
  const request = vi.fn(async (url: string) => {
    if (url.includes('/release-checks?'))
      return {
        status: 200,
        body: JSON.stringify({
          rejected: [{ slug: 'game', buildId: 'build-1', gitSha: confirm ? submission.sha : 'b'.repeat(40) }],
        }),
      };
    if (first) {
      first = false;
      return { status: 202, body: JSON.stringify({ state: 'waiting' }) };
    }
    return { status: 404, body: '{}' };
  });
  const dest = { api: 'http://127.0.0.1:4300', token: 'token', request };
  expect((await postPrototypeReview(home, 'game', submission, dest)).result.state).toBe('waiting');
  vi.setSystemTime(Date.now() + 60_001);
  expect(await retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 0, pending: 1 });
  confirm = true;
  vi.setSystemTime(Date.now() + 120_001);
  expect(await retryPrototypeReviews(home, dest, () => {})).toEqual({ accepted: 0, pending: 0 });
  expect(readdirSync(join(home, '.local/state/ogm/prototype-review-posts/rejected'))).toEqual([
    `${submission.id}.json`,
  ]);
});

it('does not send a rotated local token to a different original destination', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-rotated-destination-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  await postPrototypeReview(home, 'game', submission, {
    api: 'http://127.0.0.1:4301',
    token: 'old-token',
    request: async () => {
      throw new Error('stopped');
    },
  });
  vi.setSystemTime(Date.now() + 60_001);
  const request = vi.fn().mockResolvedValue({ status: 201, body: JSON.stringify({ id: submission.id }) });
  expect(
    await retryPrototypeReviews(home, { api: 'http://127.0.0.1:4300', token: 'new-token', request }, () => {}),
  ).toEqual({ accepted: 0, pending: 1 });
  expect(request).not.toHaveBeenCalled();
  expect(
    await retryPrototypeReviews(home, { api: 'http://127.0.0.1:4301', token: 'new-token', request }, () => {}),
  ).toEqual({ accepted: 1, pending: 0 });
});

it('atomically creates one shared signing key for concurrent publishers', async () => {
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-concurrent-key-'));
  homes.push(home);
  const moduleUrl = new URL('../src/prototype-review-posts.ts', import.meta.url).href;
  const script = `
    import {randomUUID} from 'node:crypto';
    const {postPrototypeReview}=await import(process.argv[1]);
    const submission={id:randomUUID(),track:'prototype-publish',phase:'build',category:'gameplay',ticket:'12',sha:'a'.repeat(40),media:[{kind:'build',ref:'build-1'}],question:'Review'};
    const result=await postPrototypeReview(process.argv[2],'game',submission,{api:'http://127.0.0.1:4300',token:'test-token',request:async()=>({status:503,body:''})});
    if (!result.queued) process.exit(1);
  `;
  await Promise.all(
    Array.from({ length: 6 }, () =>
      promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, moduleUrl, home]),
    ),
  );
  const dir = join(home, '.local/state/ogm/prototype-review-posts');
  const files = readdirSync(dir);
  expect(files).toHaveLength(6);
  for (const file of files) {
    const path = join(dir, file);
    const post = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...post, nextAt: 0 }));
  }
  const request = async (_url: string, init: RequestInit) => ({
    status: 201,
    body: JSON.stringify({ id: (JSON.parse(String(init.body)) as { id: string }).id }),
  });
  expect(
    await retryPrototypeReviews(home, { api: 'http://127.0.0.1:4300', token: 'test-token', request }, () => {}),
  ).toEqual({ accepted: 6, pending: 0 });
}, 30000);

it('leaves unattempted posts pending when a sweep nears its time budget', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  const home = mkdtempSync(join(tmpdir(), 'ogm-review-sweep-budget-'));
  homes.push(home);
  const submission: ReviewSubmission = {
    id: randomUUID(),
    track: 'prototype-publish',
    phase: 'build',
    category: 'gameplay',
    ticket: '12',
    sha: 'a'.repeat(40),
    media: [{ kind: 'build', ref: 'build-1' }],
    question: 'Review this build',
  };
  const dest = { api: 'http://127.0.0.1:4300', token: 'token', request: async () => ({ status: 503, body: '' }) };
  await postPrototypeReview(home, 'game', submission, dest);
  await postPrototypeReview(home, 'game', { ...submission, id: randomUUID() }, dest);
  vi.setSystemTime(Date.now() + 60_001);
  const request = vi.fn(async () => {
    vi.advanceTimersByTime(150_001);
    return { status: 503, body: '' };
  });
  const warnings: string[] = [];
  expect(await retryPrototypeReviews(home, { ...dest, request }, (line) => warnings.push(line))).toEqual({
    accepted: 0,
    pending: 2,
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(warnings).toHaveLength(2);
});
