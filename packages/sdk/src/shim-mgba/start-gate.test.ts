import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStartGate } from './start-gate.js';

afterEach(() => vi.useRealTimers());

async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  return done;
}

describe('emulator start gate', () => {
  it('starts at once when the host does not hold startup for a restore', async () => {
    const gate = createStartGate();
    gate.booted(12_000);
    expect(await settled(gate.ready)).toBe(true);
  });

  it('waits for the host resume that follows its startup restore', async () => {
    const gate = createStartGate();
    gate.paused(true);
    gate.booted(12_000);
    expect(await settled(gate.ready)).toBe(false);
    gate.paused(false);
    expect(await settled(gate.ready)).toBe(true);
  });

  it('starts anyway after the timeout when the host never resumes', async () => {
    vi.useFakeTimers();
    const gate = createStartGate();
    gate.paused(true);
    gate.booted(12_000);
    vi.advanceTimersByTime(11_999);
    expect(await settled(gate.ready)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await settled(gate.ready)).toBe(true);
  });

  it('does not treat a later pause as a startup hold', async () => {
    const gate = createStartGate();
    gate.booted(12_000);
    gate.paused(true);
    expect(await settled(gate.ready)).toBe(true);
  });
});
