import { expect, it, vi } from 'vitest';

import { memoryPlatform } from '../src/memory.js';
import { SeqAllocator } from '../src/seq.js';

it('reserves a block before issuing a number and skips unused numbers after a restart', () => {
  const platform = memoryPlatform({ random: (count) => new Uint8Array(count) });
  let sequence = SeqAllocator.open(platform);
  expect(Array.from({ length: 5 }, () => sequence.allocate())).toEqual([1, 2, 3, 4, 5]);
  expect(platform.fs.readText('/OGM/data/seq')).toBe('16');
  sequence = SeqAllocator.open(platform);
  let previous = sequence.allocate();
  expect(previous).toBe(17);
  for (let index = 6; index < 10_000; index += 1) {
    if (index % 13 === 0) sequence = SeqAllocator.open(platform);
    const next = sequence.allocate();
    expect(next).toBeGreaterThan(previous);
    previous = next;
  }
});

it('keeps a failed reservation from issuing a number and rejects corrupt reservations', () => {
  const platform = memoryPlatform({ random: (count) => new Uint8Array(count) });
  const write = vi.spyOn(platform.fs, 'writeAtomic').mockImplementationOnce(() => {
    throw new Error('Device write failed');
  });
  expect(() => SeqAllocator.open(platform)).toThrow('Device write failed');
  expect(platform.fs.readText('/OGM/data/seq')).toBeNull();
  write.mockRestore();
  const sequence = SeqAllocator.open(platform);
  expect(Array.from({ length: 16 }, () => sequence.allocate())).toEqual(
    Array.from({ length: 16 }, (_, index) => index + 1),
  );
  const nextReservation = vi.spyOn(platform.fs, 'writeAtomic').mockImplementationOnce(() => {
    throw new Error('Device write failed');
  });
  expect(() => sequence.allocate()).toThrow('Device write failed');
  expect(platform.fs.readText('/OGM/data/seq')).toBe('16');
  nextReservation.mockRestore();
  expect(sequence.allocate()).toBe(17);
  platform.fs.writeAtomic('/OGM/data/seq', '1.5');
  expect(() => SeqAllocator.open(platform)).toThrow('Invalid device sequence reservation');
});
