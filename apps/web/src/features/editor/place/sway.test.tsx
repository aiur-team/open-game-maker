import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { swung, useSway, type Sway } from './sway';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const FRAME = 1 / 60;
/** What the thing does while the hand moves `by` pixels in each frame. */
function swing(frames: number, by: number, from: Sway = { angle: 0, speed: 0 }) {
  const angles: number[] = [];
  let sway = from;
  for (let frame = 1; frame <= frames; frame++) {
    sway = swung(sway, by, FRAME, frame * FRAME);
    angles.push(sway.angle);
  }
  return { sway, angles };
}

it('stays behind the hand, and never goes far', () => {
  expect(swing(20, 6).sway.angle).toBeGreaterThan(5);
  expect(swing(20, -6).sway.angle).toBeLessThan(-5);
  for (const angle of swing(120, 400).angles) expect(Math.abs(angle)).toBeLessThanOrEqual(14);
});

it('comes to a light swing in a hand that rests', () => {
  const { angles } = swing(600, 0, swing(20, 30).sway);
  const late = angles.slice(300).map(Math.abs);
  expect(Math.max(...late)).toBeLessThan(4);
  expect(Math.max(...late)).toBeGreaterThan(1);
});

function Hanging({ x, active }: { x: number; active?: boolean }) {
  return <div ref={useSway({ x, y: 0 }, active)} data-testid="hand" />;
}
async function carried(active?: boolean) {
  cleanup();
  const { getByTestId, rerender } = render(<Hanging x={0} active={active} />);
  for (let x = 10; x <= 100; x += 10) {
    rerender(<Hanging x={x} active={active} />);
    await act(() => vi.advanceTimersByTimeAsync(16));
  }
  return parseFloat(getByTestId('hand').style.getPropertyValue('--sway') || '0');
}

it('tilts the picture it is on', async () => {
  expect(await carried()).toBeGreaterThan(3);
});

it('does nothing for someone who asked for less motion, nor to a picture that does not hang', async () => {
  expect(await carried(false)).toBe(0);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
  expect(await carried()).toBe(0);
});
