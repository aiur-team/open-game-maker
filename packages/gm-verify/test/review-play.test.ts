import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Browser, Page } from 'playwright';
import { REVIEW_PHONE, sampleReviewMemory, watchReviewCrash } from '../src/review-play.js';

afterEach(() => vi.useRealTimers());

describe('review Play crash monitor', () => {
  it('uses the requested iPhone viewport', () => {
    expect(REVIEW_PHONE).toEqual({ width: 390, height: 844, deviceScaleFactor: 3, hasTouch: true });
  });

  it.each(['crash', 'close'])('fails on page %s', (event) => {
    const page = new EventEmitter();
    const browser = new EventEmitter();
    const watch = watchReviewCrash(page as unknown as Page, browser as unknown as Browser);
    page.emit(event);
    expect(watch.crashed()).toBe(true);
    watch.dispose();
    expect(page.listenerCount(event)).toBe(0);
  });

  it('fails on browser termination', () => {
    const page = new EventEmitter();
    const browser = new EventEmitter();
    const watch = watchReviewCrash(page as unknown as Page, browser as unknown as Browser);
    browser.emit('disconnected');
    expect(watch.crashed()).toBe(true);
    watch.dispose();
  });

  it('detects repeated navigations in one frame within a minute', () => {
    vi.useFakeTimers();
    const page = new EventEmitter();
    const browser = new EventEmitter();
    const watch = watchReviewCrash(page as unknown as Page, browser as unknown as Browser);
    const frame = {};
    page.emit('framenavigated', frame);
    page.emit('framenavigated', {});
    page.emit('framenavigated', frame);
    vi.advanceTimersByTime(61_000);
    page.emit('framenavigated', frame);
    expect(watch.crashed()).toBe(false);
    page.emit('framenavigated', frame);
    page.emit('framenavigated', frame);
    page.emit('framenavigated', frame);
    expect(watch.crashed()).toBe(true);
    watch.dispose();
  });
});

it('sums available memory samples across the shell and game frames', async () => {
  const page = {
    frames: () => [
      { evaluate: async () => ({ heap: 100, images: 400 }) },
      { evaluate: async () => ({ heap: 200, images: 800 }) },
    ],
  } as unknown as Page;
  await expect(sampleReviewMemory(page)).resolves.toEqual({ heap: 300, images: 1200 });
});
