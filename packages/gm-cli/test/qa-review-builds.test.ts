import { expect, it, vi } from 'vitest';
import {
  QA_SCREENSHOT_TIMEOUT_MS,
  SLOW_HOST_ACTION_TIMEOUT_MS,
  captureQaStill,
  openRunningTicket,
  openReviewDeck,
  openTicketBuilds,
} from '../src/qa-review-checks.js';

it('waits for a slow menu when opening Reviews directly', async () => {
  vi.useFakeTimers();
  try {
    let mounted = false;
    const menu = {
      waitFor: async ({ timeout }: { timeout: number }) => {
        await new Promise((resolve) => setTimeout(resolve, Math.min(timeout, 30_000)));
        if (timeout < 30_000) throw new Error('not mounted');
        mounted = true;
      },
      getAttribute: async () => 'false',
      click: async () => {
        if (!mounted) throw new Error('not mounted');
      },
    };
    const row = { click: async () => {} };
    const group = { isVisible: async () => false, locator: () => ({ first: () => row }) };
    const detail = { waitFor: async () => {} };
    const card = { or: () => ({ first: () => detail }), isVisible: async () => false };
    const page = {
      viewportSize: () => ({ width: 390, height: 844 }),
      locator: (selector: string) => (selector.includes('data-review-card') ? card : menu),
      getByRole: (role: string, options: { name: unknown }) =>
        role === 'dialog' ? (options.name === 'Tasks' ? group : detail) : row,
    } as unknown as Parameters<typeof openReviewDeck>[0];
    const result = openReviewDeck(page).then(
      () => 'opened',
      () => 'failed',
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toBe('opened');
  } finally {
    vi.useRealTimers();
  }
});

it('opens Activity when the menu mounts after a slow load', async () => {
  vi.useFakeTimers();
  try {
    let mounted = false;
    const button = {
      waitFor: async ({ timeout }: { timeout: number }) => {
        await new Promise((resolve) => setTimeout(resolve, Math.min(timeout, 30_000)));
        if (timeout < 30_000) throw new Error('not mounted');
        mounted = true;
      },
      click: async ({ timeout }: { timeout: number }) => {
        if (!mounted) throw new Error('not mounted');
        expect(timeout).toBeGreaterThanOrEqual(SLOW_HOST_ACTION_TIMEOUT_MS);
      },
      getAttribute: async () => 'false',
    };
    const panel = { waitFor: async () => {} };
    const activity = { click: async () => {} };
    const page = {
      viewportSize: () => ({ width: 390, height: 844 }),
      locator: () => button,
      getByRole: (role: string, options: { name: string }) =>
        role === 'region' ? panel : options.name === 'Menu' ? button : activity,
    } as unknown as Parameters<typeof openTicketBuilds>[0];
    const result = openTicketBuilds(page).then(
      () => 'opened',
      () => 'failed',
    );
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await result).toBe('opened');
  } finally {
    vi.useRealTimers();
  }
});

it('allows a running ticket click to wait for a slow host navigation', async () => {
  const timeouts: number[] = [];
  const details = { click: async ({ timeout }: { timeout: number }) => timeouts.push(timeout) };
  const row = {
    click: async ({ timeout }: { timeout: number }) => timeouts.push(timeout),
    locator: () => ({ getByRole: () => details }),
  };
  const panel = { getByRole: () => row };
  const page = { getByRole: () => panel } as unknown as Parameters<typeof openRunningTicket>[0];

  await openRunningTicket(page, 'QA running ticket');

  expect(timeouts).toEqual([SLOW_HOST_ACTION_TIMEOUT_MS, SLOW_HOST_ACTION_TIMEOUT_MS]);
  expect(SLOW_HOST_ACTION_TIMEOUT_MS).toBeGreaterThan(20_000);
});

it('gives QA evidence screenshots time to finish on a loaded host', async () => {
  let options: { path: string; timeout: number } | undefined;
  const page = {
    screenshot: async (given: { path: string; timeout: number }) => {
      options = given;
    },
  } as unknown as Parameters<typeof captureQaStill>[0];

  await captureQaStill(page, '/tmp/still.png');

  expect(options).toEqual({ path: '/tmp/still.png', timeout: QA_SCREENSHOT_TIMEOUT_MS });
  expect(QA_SCREENSHOT_TIMEOUT_MS).toBeGreaterThan(30_000);
});
