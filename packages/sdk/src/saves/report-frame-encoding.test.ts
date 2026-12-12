import { afterEach, expect, it, vi } from 'vitest';

import { createReportViewHold, reportViewHeld } from './report-frame-encoding.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function makeHolds() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const bitmap = { width: 320, height: 180 } as ImageBitmap;
  return [createReportViewHold(bitmap), createReportViewHold(bitmap)] as const;
}

function input(type: string): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return event;
}

it.each([0, 1])('keeps input blocked until both independent capture holds end (release %i first)', (first) => {
  const holds = makeHolds();
  const releases = [holds[0](), holds[1]()];
  try {
    expect(reportViewHeld()).toBe(true);
    expect(input('keydown').defaultPrevented).toBe(true);
    expect(input('pointerdown').defaultPrevented).toBe(true);
    releases[first]!();
    expect(reportViewHeld()).toBe(true);
    expect(input('keydown').defaultPrevented).toBe(true);
    expect(input('pointerdown').defaultPrevented).toBe(true);
    releases[1 - first]!();
    expect(reportViewHeld()).toBe(false);
    expect(input('keydown').defaultPrevented).toBe(false);
    expect(input('pointerdown').defaultPrevented).toBe(false);
  } finally {
    for (const release of releases) release();
  }
});

it('keeps an existing hold active when another capture cannot start', () => {
  const [hold] = makeHolds();
  const release = hold();
  try {
    const failing = createReportViewHold({ width: 1, height: 1 } as ImageBitmap, () => {
      throw new Error('cannot hold input');
    });
    expect(failing).toThrow('cannot hold input');
    expect(reportViewHeld()).toBe(true);
    expect(input('keydown').defaultPrevented).toBe(true);
    expect(input('pointerdown').defaultPrevented).toBe(true);
  } finally {
    release();
  }
  expect(input('keydown').defaultPrevented).toBe(false);
  expect(reportViewHeld()).toBe(false);
});
