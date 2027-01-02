import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { commandReached, NOTE, PICK_NOTE, reached, reviewE2e, type Report } from '../src/qa-review-e2e.js';
import { legacyReviewSteps } from '../src/qa-review-legacy-steps.js';
import { reviewOptionImageReady, reviewRoundMediaReady } from '../src/qa-review-media.js';
import { gm, quietContext, tempDir } from './helpers.js';

const openDeck = vi.hoisted(() =>
  vi.fn<(page: unknown, origin: string, gameId: string) => Promise<void>>(async () => {}),
);
type SendCommand = {
  sendCommand(send: unknown): Promise<void>;
  page: { getByRole(role: string, options: { name: string }): unknown };
};
const cardSteps = vi.hoisted(() => vi.fn<(options: SendCommand) => Promise<void>>());
const screenshotTimeouts = vi.hoisted(() => vi.fn());
vi.mock('../src/qa-review-checks.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/qa-review-checks.js')>()),
  settleMedia: async () => {},
  openReviewItem: async () => {},
  mediaFailures: async () => [],
  swipeDeckFailures: async () => [],
  optionFailures: async () => [],
}));
// The cards have their own browser test; here the run opens them and sends the Command's answer.
vi.mock('../src/qa-review-card-steps.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/qa-review-card-steps.js')>()),
  openGameReviews: openDeck,
  sharedReviewSteps: cardSteps,
}));
vi.mock('../src/qa-review-touch.js', () => ({ swipeReviewMedia: async () => {} }));

// The hammer's ticket-detail steps (#873) run first in each size and have their own browser test; this suite drives the
// review deck.
const ticketSteps = vi.hoisted(() =>
  vi.fn(async (_page: unknown, _origin: string, capture?: (label: string) => Promise<void>) => {
    if (capture) await capture('ticket-running');
  }),
);
vi.mock('../src/qa-ticket-detail-e2e.js', () => ({ ticketDetailSteps: ticketSteps }));

afterEach(() => {
  vi.unstubAllGlobals();
  ticketSteps.mockClear();
  screenshotTimeouts.mockClear();
});

it('captures the shared ticket step failure and its URL at each size', async () => {
  ticketSteps.mockImplementation(async () => {
    throw new Error('locator.click: timeout\nwaiting for Details');
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({})),
  );
  const page = {
    url: () => 'https://app.example.test/all',
    screenshot: async ({ path, timeout }: { path: string; timeout: number }) => {
      screenshotTimeouts(timeout);
      writeFileSync(path, 'still');
    },
  };
  const context = { ...quietContext, newPage: async () => page, close: async () => {} };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof reviewE2e>[0];
  try {
    const results = await reviewE2e(browser, {
      origin: 'https://app.example.test',
      api: 'http://127.0.0.1:4300',
      internalToken: 'test',
      cookie: { name: 'session', value: 'test' },
      out: tempDir(),
      injectRegression: false,
      breakMedia: false,
      stamp: 'test',
      creatorOnly: true,
    });
    expect(results).toHaveLength(4);
    for (const result of results) {
      expect(result.url).toBe('https://app.example.test/all');
      expect(result.failure).toContain('waiting for Details');
      expect(result.stills).toHaveLength(1);
    }
    expect(screenshotTimeouts.mock.calls.map(([timeout]) => timeout)).toEqual([5_000, 5_000, 5_000, 5_000]);
  } finally {
    ticketSteps.mockReset();
  }
});

it('requires daemon fixtures for a daemon run and sends its lease only to review seeding', async () => {
  ticketSteps.mockImplementation(async () => {});
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/review-fixtures') && init?.method === 'POST')
      return Response.json({ gameId: 'g_qa', roundId: 'qa-round', decisionId: 'qa_test', mode: 'recorder' });
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetch);
  const page = { url: () => 'https://app.example.test/all', close: async () => {}, screenshot: async () => {} };
  const context = { ...quietContext, newPage: async () => page, close: async () => {} };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof reviewE2e>[0];
  const results = await reviewE2e(browser, {
    origin: 'https://app.example.test',
    api: 'http://127.0.0.1:4300',
    internalToken: 'test',
    cookie: { name: 'session', value: 'test' },
    out: tempDir(),
    injectRegression: false,
    breakMedia: false,
    stamp: 'test',
    daemonLease: 'a'.repeat(32),
  });
  expect(results.every((result) => result.failure?.includes('daemon'))).toBe(true);
  const seed = fetch.mock.calls.find(
    ([url, init]) => String(url).endsWith('/review-fixtures') && init?.method === 'POST',
  );
  expect(JSON.parse(String(seed?.[1]?.body))).toMatchObject({ daemonLease: 'a'.repeat(32) });
  const deletes = fetch.mock.calls.filter(
    ([url, init]) => String(url).includes('/review-fixtures') && init?.method === 'DELETE',
  );
  expect(deletes.length).toBeGreaterThan(0);
  expect(deletes.every(([, init]) => new Headers(init?.headers).get('x-ogm-qa-daemon-lease') === 'a'.repeat(32))).toBe(
    true,
  );
  const tickets = fetch.mock.calls.filter(
    ([url, init]) => String(url).endsWith('/ticket-fixtures') && init?.method === 'POST',
  );
  // The owner cannot open the QA tickets: only the creator's check seeds them (#3005).
  expect(tickets).toEqual([]);
  ticketSteps.mockReset();
});

it('captures the review page and named wait when opening the deck fails', async () => {
  openDeck.mockRejectedValueOnce(new Error('wait for review row QA review: timeout'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ gameId: 'g_qa', decisionId: 'qa_test' })),
  );
  const page = {
    url: () => 'https://app.example.test/all',
    goto: async () => {},
    close: async () => {},
    screenshot: async ({ path, timeout }: { path: string; timeout: number }) => {
      screenshotTimeouts(timeout);
      writeFileSync(path, 'still');
    },
    getByRole: () => ({}),
  };
  const context = { ...quietContext, newPage: async () => page, close: async () => {} };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof reviewE2e>[0];
  const results = await reviewE2e(browser, {
    origin: 'https://app.example.test',
    api: 'http://127.0.0.1:4300',
    internalToken: 'test',
    cookie: { name: 'session', value: 'test' },
    out: tempDir(),
    injectRegression: false,
    breakMedia: false,
    stamp: 'test',
  });
  expect(results[0]?.failure).toContain('wait for review row QA review: timeout');
  expect(results[0]?.stills.some((still) => /review-failure\.png$/u.test(still))).toBe(true);
  expect(results[0]?.url).toBe('https://app.example.test/all');
  expect(screenshotTimeouts.mock.calls.some(([timeout]) => timeout === 5_000)).toBe(true);
});

it('checks creator ticket and review reads while leaving owner verdicts unchecked', async () => {
  ticketSteps.mockImplementation(async () => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/review-fixtures') && init?.method === 'POST')
        return Response.json({ gameId: 'g_qa', roundId: 'qa-round', decisionId: 'qa_test' });
      return Response.json({});
    }),
  );
  let ownerAllowed = false;
  let mediaBroken = false;
  let htmlFallback = false;
  const request = {
    get: vi.fn(async (url: string) => {
      if (url.endsWith('/me/commands')) return new Response('', { status: ownerAllowed ? 200 : 403 });
      if (url.endsWith('/review-rounds'))
        return Response.json({
          rounds: [
            {
              id: 'qa-round',
              question: 'QA review round',
              media: ['still', 'clip', 'audio'].map((kind) => ({ kind, url: `https://app.example.test/${kind}` })),
            },
          ],
        });
      const kind = url.split('/').at(-1);
      const mime = htmlFallback
        ? 'text/html'
        : kind === 'still'
          ? 'image/png'
          : kind === 'clip'
            ? 'video/mp4'
            : 'audio/mpeg';
      return new Response('media', { status: mediaBroken ? 404 : 200, headers: { 'content-type': mime } });
    }),
  };
  // Playwright response methods, not Fetch Response properties.
  const get = async (url: string) => {
    const response = await request.get(url);
    return {
      ok: () => response.ok,
      status: () => response.status,
      headers: () => Object.fromEntries(response.headers),
      json: () => response.json(),
      body: async () => Buffer.from(await response.arrayBuffer()),
    };
  };
  let decodeFailed = false;
  const page = {
    close: async () => {},
    evaluate: async () => !decodeFailed,
    url: () => 'https://app.example.test/all',
    screenshot: async () => {},
  };
  const context = { ...quietContext, newPage: async () => page, close: async () => {}, request: { get } };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof reviewE2e>[0];
  const config = {
    origin: 'https://app.example.test',
    api: 'http://127.0.0.1:4300',
    internalToken: 'test',
    cookie: { name: 'session', value: 'test' },
    out: tempDir(),
    injectRegression: false,
    breakMedia: false,
    stamp: 'test',
    creatorOnly: true,
  };
  const results = await reviewE2e(browser, config);
  expect(results.every((result) => result.ok)).toBe(true);
  expect(request.get.mock.calls.some(([url]) => url.endsWith('/me/commands'))).toBe(true);
  ownerAllowed = true;
  const allowed = await reviewE2e(browser, config);
  expect(allowed.every((result) => result.failure?.includes('expected 403'))).toBe(true);
  ownerAllowed = false;
  mediaBroken = true;
  const broken = await reviewE2e(browser, config);
  expect(broken.every((result) => result.failure?.includes('failed to load'))).toBe(true);
  mediaBroken = false;
  htmlFallback = true;
  const html = await reviewE2e(browser, config);
  expect(html.every((result) => result.failure?.includes('failed to load'))).toBe(true);
  htmlFallback = false;
  decodeFailed = true;
  const invalidMedia = await reviewE2e(browser, config);
  expect(invalidMedia.every((result) => result.failure?.includes('failed to decode'))).toBe(true);
  ticketSteps.mockImplementation(async (_page, _origin, capture) => {
    if (capture) await capture('ticket-running');
  });
});

it('rejects broken images and unloaded video or audio in the production readiness gate', () => {
  const image = { naturalWidth: 100 };
  const video = { readyState: 2 };
  const audio = { duration: 2 };
  const deck = { querySelector: (kind: string) => ({ img: image, video, audio })[kind as 'img' | 'video' | 'audio'] };
  vi.stubGlobal('document', {
    querySelector: (selector: string) => (selector === '.build-review-dialog' ? deck : image),
  });
  expect(reviewRoundMediaReady()).toBe(true);
  expect(reviewOptionImageReady()).toBe(true);
  image.naturalWidth = 0;
  expect(reviewRoundMediaReady()).toBe(false);
  expect(reviewOptionImageReady()).toBe(false);
  image.naturalWidth = 100;
  video.readyState = 1;
  expect(reviewRoundMediaReady()).toBe(false);
  video.readyState = 2;
  audio.duration = 0;
  expect(reviewRoundMediaReady()).toBe(false);
  audio.duration = 0.5;
  expect(reviewRoundMediaReady()).toBe(false);
});

it.each(['image', 'video', 'audio', 'option'] as const)(
  'fails the steps of the earlier review dialog when %s media does not load',
  async (broken) => {
    const image = { naturalWidth: broken === 'image' ? 0 : 100 };
    const video = { readyState: broken === 'video' ? 1 : 2 };
    const audio = { duration: broken === 'audio' ? 0 : 2 };
    const deck = { querySelector: (kind: string) => ({ img: image, video, audio })[kind as 'img' | 'video' | 'audio'] };
    vi.stubGlobal('document', {
      querySelector: (selector: string) =>
        selector === '.build-review-dialog' ? deck : { naturalWidth: broken === 'option' ? 0 : 100 },
    });
    const element = {
      click: async () => {},
      waitFor: async () => {},
      fill: async () => {},
      scrollIntoViewIfNeeded: async () => {},
      boundingBox: async () => ({ x: 0, y: 0, width: 100, height: 100 }),
      evaluate: async () => ({ x: 50, y: 50 }),
      first() {
        return this;
      },
      locator() {
        return this;
      },
      getByText() {
        return this;
      },
      getByRole() {
        return this;
      },
      getByLabel() {
        return this;
      },
      filter() {
        return this;
      },
    };
    const page = {
      getByRole: () => element,
      getByLabel: () => element,
      locator: () => element,
      waitForFunction: async (check: () => boolean) => {
        if (!check()) throw new Error('media did not load');
      },
    } as unknown as Parameters<typeof legacyReviewSteps>[0];
    const quiet = async () => {};
    const dialog = element as unknown as Parameters<typeof legacyReviewSteps>[1];
    const step = broken === 'option' ? 'wait for Command image' : 'load the round image, video and audio';
    await expect(legacyReviewSteps(page, dialog, quiet, quiet, 3, NOTE, PICK_NOTE)).rejects.toThrow(
      `${step}: media did not load`,
    );
  },
);

async function runAnswerReceiptCase(
  delivery: 'late' | 'immediate',
  routeAnswer: { status: string; option_id: string } = { status: 'answered', option_id: 'b' },
  responseStatus = 200,
) {
  let reportReads = 0;
  let responseWaitRegistered = false;
  let responseBodyRead = false;
  let resolveAnswer!: (response: FakeAnswerResponse) => void;
  let answerResponse: Promise<FakeAnswerResponse>;
  const responseOrdering: boolean[] = [];
  const roundPollCounts: number[] = [];
  const answerPath = '/api/v1/games/g_qa/commands/qa_test/answer';
  const fakeAnswerResponse: FakeAnswerResponse = {
    request: () => ({ method: () => 'POST' }),
    url: () => `https://app.example.test${answerPath}`,
    ok: () => responseStatus >= 200 && responseStatus < 300,
    status: () => responseStatus,
    json: async () => {
      responseBodyRead = true;
      return routeAnswer;
    },
  };
  const resetAnswerResponse = () => {
    reportReads = 0;
    responseWaitRegistered = false;
    responseBodyRead = false;
    answerResponse = new Promise((resolve) => (resolveAnswer = resolve));
  };
  resetAnswerResponse();
  cardSteps.mockImplementation(({ page, sendCommand }) =>
    sendCommand(page.getByRole('button', { name: 'Send review' })),
  );
  const waitingRound: Report['round'] = { verdict: null, notes: null, dispatch: null };

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/review-fixtures') && init?.method === 'POST') {
        resetAnswerResponse();
        return Response.json({ gameId: 'g_qa', decisionId: 'qa_test', options: 3 });
      }
      if (url.pathname.includes('/review-fixtures/') && init?.method !== 'DELETE') {
        reportReads += 1;
        let report: Report;
        if (delivery === 'late' && reportReads === 1) report = { round: waitingRound, received: [] };
        else if (delivery === 'immediate' && reportReads === 1)
          report = {
            round: waitingRound,
            received: [
              {
                kind: 'answer',
                response: JSON.stringify({
                  kind: 'question_answers',
                  answers: [{ option_id: 'b', verdict: 'like' }],
                  notes: PICK_NOTE,
                }),
              },
            ],
          };
        else if (delivery === 'immediate' && reportReads === 2)
          report = {
            round: waitingRound,
            received: [
              {
                kind: 'answer',
                response: JSON.stringify({
                  kind: 'question_answers',
                  answers: [{ option_id: 'b', verdict: 'like' }],
                  notes: PICK_NOTE,
                }),
              },
            ],
          };
        else
          report = {
            round: { verdict: 'needs_work', notes: NOTE, dispatch: null },
            received: [
              {
                kind: 'answer',
                response: JSON.stringify({
                  kind: 'question_answers',
                  answers: [{ option_id: 'b', verdict: 'like' }],
                  notes: PICK_NOTE,
                }),
              },
              { kind: 'rework', reason: NOTE },
            ],
          };
        if (delivery === 'immediate') roundPollCounts.push(reportReads);
        if (reportReads === 1 && report.received.some((item) => item.kind === 'answer'))
          responseOrdering.push(responseBodyRead);
        return Response.json(report);
      }
      return Response.json({});
    }),
  );

  const makeLocator = (name = ''): FakeLocator => ({
    click: async () => {
      if (name === 'Send review') {
        if (!responseWaitRegistered) throw new Error('answer response waiter was not registered before the click');
        resolveAnswer(fakeAnswerResponse);
      }
    },
    waitFor: async () => {},
    fill: async () => {},
    scrollIntoViewIfNeeded: async () => {},
    boundingBox: async () => ({ x: 0, y: 0, width: 100, height: 100 }),
    evaluate: async () => ({ x: 50, y: 50 }),
    first() {
      return this;
    },
    locator() {
      return this;
    },
    getByText() {
      return this;
    },
    getByRole(_role, options) {
      return makeLocator(String(options?.name ?? ''));
    },
    getByLabel() {
      return this;
    },
    filter() {
      return this;
    },
    count: async () => 0,
    innerText: async () => '',
  });

  const page = {
    url: () => 'https://app.example.test/all',
    goto: async () => {},
    close: async () => {},
    screenshot: async ({ path, timeout }: { path: string; timeout: number }) => {
      screenshotTimeouts(timeout);
      writeFileSync(path, 'still');
    },
    getByRole: (_role: string, options?: { name?: string | RegExp }) => makeLocator(String(options?.name ?? '')),
    getByLabel: () => makeLocator(),
    locator: () => makeLocator(),
    waitForFunction: async () => {},
    waitForResponse: (matches: (response: FakeAnswerResponse) => boolean) => {
      if (!matches(fakeAnswerResponse)) throw new Error('unexpected answer request');
      responseWaitRegistered = true;
      return answerResponse;
    },
  };
  const context = {
    ...quietContext,
    close: async () => {},
    newPage: async () => page,
  };
  const browser = { newContext: async () => context } as unknown as Parameters<typeof reviewE2e>[0];
  const results = await reviewE2e(browser, {
    origin: 'https://app.example.test',
    api: 'http://127.0.0.1:4300',
    internalToken: 'test',
    cookie: { name: 'session', value: 'test' },
    out: tempDir(),
    injectRegression: false,
    breakMedia: false,
    stamp: `receipt-${delivery}`,
  });
  return { results, responseOrdering, roundPollCounts };
}

type FakeAnswerResponse = {
  request: () => { method: () => string };
  url: () => string;
  ok: () => boolean;
  status: () => number;
  json: () => Promise<{ status: string; option_id: string }>;
};

type FakeLocator = {
  click: () => Promise<void>;
  waitFor: () => Promise<void>;
  fill: (_value: string) => Promise<void>;
  scrollIntoViewIfNeeded: () => Promise<void>;
  boundingBox: () => Promise<{ x: number; y: number; width: number; height: number }>;
  evaluate: () => Promise<{ x: number; y: number }>;
  first: () => FakeLocator;
  locator: () => FakeLocator;
  getByText: () => FakeLocator;
  getByRole: (_role: string, options?: { name?: string | RegExp }) => FakeLocator;
  getByLabel: () => FakeLocator;
  filter: () => FakeLocator;
  count: () => Promise<number>;
  innerText: () => Promise<string>;
};

describe('Command answer receipt timing', () => {
  it('fails before later polling can hide a delayed aiur receipt', async () => {
    const { results } = await runAnswerReceiptCase('late');
    expect(results).toHaveLength(4);
    for (const result of results) {
      expect(result.ok).toBe(false);
      expect(result.failure).toContain(
        'the Command answer did not reach aiur when the direct answer route acknowledged',
      );
    }
  });

  it('accepts the immediate Command receipt while the review round reconciles later', async () => {
    const { results, responseOrdering, roundPollCounts } = await runAnswerReceiptCase('immediate');
    expect(results).toHaveLength(4);
    expect(results.every((result) => result.ok)).toBe(true);
    // The QA game is in none of the owner's lists, so its reviews open by game id (#3005).
    expect(openDeck).toHaveBeenLastCalledWith(expect.anything(), 'https://app.example.test', 'g_qa');
    expect(ticketSteps).not.toHaveBeenCalled();
    expect(responseOrdering).toEqual([true, true, true, true]);
    expect(roundPollCounts).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(screenshotTimeouts.mock.calls.length).toBeGreaterThan(0);
    expect(screenshotTimeouts.mock.calls.every(([timeout]) => timeout === 90_000)).toBe(true);
  });

  it('rejects a route response for a different option even when the report contains B', async () => {
    const { results } = await runAnswerReceiptCase('immediate', { status: 'answered', option_id: 'a' });
    expect(results).toHaveLength(4);
    expect(results.every((result) => !result.ok)).toBe(true);
    expect(results.every((result) => result.failure === 'the Command answer route did not confirm choice B')).toBe(
      true,
    );
  });

  it('rejects a non-success direct answer response even when its body confirms B', async () => {
    const { results } = await runAnswerReceiptCase('immediate', { status: 'answered', option_id: 'b' }, 503);
    expect(results).toHaveLength(4);
    expect(
      results.every((result) => !result.ok && result.failure?.includes('the Command answer route returned 503')),
    ).toBe(true);
  });

  it('rejects a direct answer response that is not answered', async () => {
    const { results } = await runAnswerReceiptCase('immediate', { status: 'pending', option_id: 'b' });
    expect(results).toHaveLength(4);
    expect(
      results.every((result) => !result.ok && result.failure === 'the Command answer route did not confirm choice B'),
    ).toBe(true);
  });
});

function host(qa: string) {
  const home = tempDir();
  const env = join(home, '.config', 'ogm', 'env');
  mkdirSync(env, { recursive: true });
  writeFileSync(
    join(env, 'api.env'),
    'OGM_APP_ORIGIN=https://app.example.test\nOGM_API_PORT=4300\nOGM_INTERNAL_TOKEN=t\n',
  );
  if (qa) writeFileSync(join(env, 'qa.env'), qa);
  return home;
}

describe('gm qa review-e2e', () => {
  // The deploy hook reads the last line, so a host that cannot run the E2E still ends with a failing exit line.
  it('fails with its exit line when the host has no QA session', async () => {
    const { code, out, err } = await gm(['qa', 'review-e2e'], { home: host('') });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe('exit=1 qa-review-e2e');
    expect(err.join('\n')).toContain('ops/bin/ogm-qa-session');
  });

  it('labels creator-only failures distinctly and rejects owner-only fault injection', async () => {
    const review = await gm(['qa', 'review-e2e', '--creator-only'], { home: host('') });
    expect(review.code).toBe(1);
    expect(review.out.at(-1)).toBe('exit=1 qa-review-creator-e2e');
    const chat = await gm(['qa', 'ticket-chat', '--creator-only'], { home: host('') });
    expect(chat.code).toBe(1);
    expect(chat.out.at(-1)).toBe('exit=1 qa-ticket-chat-creator');
    const invalid = await gm(['qa', 'review-e2e', '--creator-only', '--break-media'], { home: host('') });
    expect(invalid.code).toBe(1);
    expect(invalid.err.join('\n')).toContain('requires the full owner check');
  });

  it('fails with its exit line when the QA session has expired', async () => {
    const qa =
      'OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=v\nOGM_QA_SESSION_EXPIRES=2020-01-01T00:00:00.000Z\n';
    const { code, out, err } = await gm(['qa', 'review-e2e'], { home: host(qa) });
    expect(code).toBe(1);
    expect(out.at(-1)).toBe('exit=1 qa-review-e2e');
    expect(err.join('\n')).toContain('expired');
  });

  it('cleans up its own daemon lease if startup is refused', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 409 }))
      .mockResolvedValueOnce(new Response('', { status: 409 }));
    vi.stubGlobal('fetch', fetcher);
    const result = await gm(['qa', 'review-e2e', '--daemon'], {
      home: host('OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=v\n'),
    });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('QA daemon start returned 409');
    expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'DELETE']);
    const [started, stopped] = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(started.lease).toMatch(/^[a-f0-9]{32}$/u);
    expect(stopped).toEqual(started);
  });

  // Two runs at once share the host's one QA game: each clears and seeds its fixtures, so one wiped the other's cards
  // and the deck never opened (#875). A second run waits for the first and gives up rather than run alongside it.
  it('does not start while another run holds the QA game', async () => {
    const env = join(host('OGM_QA_SESSION_COOKIE_NAME=s\nOGM_QA_SESSION_COOKIE=v\n'), '.config', 'ogm', 'env');
    const { acquireSlot } = await import('@ogm/gm-verify');
    const held = await acquireSlot({ runtimeDir: join(env, 'qa-review-e2e-lock'), slots: 1 });
    const launched = vi.fn();
    vi.stubGlobal('fetch', launched);
    try {
      // Another home on the same QA env (another user or service) waits too: the lock follows the QA game.
      const { code, out, err } = await gm(['qa', 'review-e2e'], {
        home: tempDir(),
        env: { OGM_ENV_DIR: env, OGM_QA_LOCK_WAIT_MS: '50' },
      });
      expect(code).toBe(1);
      expect(out.at(-1)).toBe('exit=1 qa-review-e2e');
      expect(err.join('\n')).toContain('another review E2E still held the QA game');
      expect(launched).not.toHaveBeenCalled();
    } finally {
      held.release();
    }
  });
});

describe('verdicts reaching aiur', () => {
  const delivered: Report = {
    round: { verdict: 'needs_work', notes: NOTE, dispatch: 'delivered' },
    received: [
      {
        kind: 'answer',
        response: JSON.stringify({
          kind: 'question_answers',
          answers: [{ option_id: 'b', verdict: 'like' }],
          notes: PICK_NOTE,
        }),
      },
      { kind: 'rework', reason: `<!-- marker -->\n${NOTE}` },
    ],
  };

  it('passes only when the round note and the Command pick with its note both arrived', () => {
    expect(reached(delivered)).toBeNull();
  });

  it('requires the Command pick and note to have reached aiur before the answer response completes', () => {
    expect(commandReached(delivered)).toBeNull();
    expect(
      commandReached({ ...delivered, received: delivered.received.filter((item) => item.kind !== 'answer') }),
    ).toBe('the Command answer did not reach aiur');
    expect(commandReached({ ...delivered, received: [{ kind: 'answer', option: 'a', response: PICK_NOTE }] })).toBe(
      'the Command answer is not B with its note',
    );
    expect(
      commandReached({ ...delivered, received: [{ kind: 'answer', option: 'b', response: 'no creator note' }] }),
    ).toBe('the Command answer is not B with its note');
    expect(
      commandReached({
        ...delivered,
        received: [
          {
            kind: 'answer',
            response: JSON.stringify({
              kind: 'question_answers',
              answers: [{ option_id: 'b', verdict: 'dislike' }],
              notes: PICK_NOTE,
            }),
          },
        ],
      }),
    ).toBe('the Command answer is not B with its note');
  });

  it('rejects extra judgments and missing or altered notes in a valid Command receipt', () => {
    const receipt = (answers: unknown[], notes?: string) => ({
      ...delivered,
      received: [
        {
          kind: 'answer',
          response: JSON.stringify({
            kind: 'question_answers',
            answers,
            ...(notes === undefined ? {} : { notes }),
          }),
        },
      ],
    });
    expect(
      commandReached(
        receipt(
          [
            { option_id: 'b', verdict: 'like' },
            { option_id: 'a', verdict: 'like' },
          ],
          PICK_NOTE,
        ),
      ),
    ).toBe('the Command answer is not B with its note');
    expect(commandReached(receipt([{ option_id: 'b', verdict: 'like' }]))).toBe(
      'the Command answer is not B with its note',
    );
    expect(commandReached(receipt([{ option_id: 'b', verdict: 'like' }], `unexpected ${PICK_NOTE}`))).toBe(
      'the Command answer is not B with its note',
    );
  });

  it('fails when the round verdict stayed in the app', () => {
    expect(reached({ ...delivered, received: delivered.received.filter((item) => item.kind !== 'rework') })).toBe(
      'the round verdict did not reach aiur',
    );
  });

  it('fails when the Command answer is not the pick the creator made', () => {
    const wrong = { kind: 'answer', option: 'a' };
    expect(reached({ ...delivered, received: [delivered.received[1]!, wrong] })).toBe(
      'the Command answer is not B with its note',
    );
  });
});
