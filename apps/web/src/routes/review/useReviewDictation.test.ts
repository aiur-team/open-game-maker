import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { useReviewDictation } from './useReviewDictation';

const listeners = vi.hoisted(() => new Map<string, (value: unknown) => void>());
vi.mock('@ogm/voice-client', () => ({
  Dictation: class {
    static isSupported = () => true;
    on(name: string, listener: (value: unknown) => void) {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    }
    pressStart() {}
    pressEnd() {}
    cancel() {}
  },
}));

// The Executor chat opens beside a review, and voice there takes the microphone from the note.
it('puts what was said so far in the note when another chat takes the microphone', () => {
  const note = vi.fn();
  const { result } = renderHook(() => useReviewDictation('g_1', 'owner', note));
  act(() => result.current.toggle());
  act(() => listeners.get('transcript')?.({ kind: 'partial', text: 'Make the door' }));
  act(() => listeners.get('transcript')?.({ kind: 'partial', text: 'Make the door red' }));
  act(() => listeners.get('error')?.({ code: 'dictation_interrupted', message: '' }));
  expect(note).toHaveBeenCalledExactlyOnceWith('Make the door red');
  expect(result.current).toMatchObject({ phase: 'idle', error: '' });

  act(() => result.current.toggle());
  act(() => listeners.get('error')?.({ code: 'mic_denied', message: '' }));
  expect(result.current.error).toContain('Check your microphone');
  expect(note).toHaveBeenCalledOnce();
});

it('puts what was said in the note when the final transcript never arrives', () => {
  vi.useFakeTimers();
  try {
    const note = vi.fn();
    const { result } = renderHook(() => useReviewDictation('g_1', 'owner', note));
    act(() => result.current.toggle());
    act(() => listeners.get('transcript')?.({ kind: 'partial', text: 'Make the door red' }));
    act(() => result.current.toggle());
    act(() => vi.advanceTimersByTime(10_000));
    expect(note).toHaveBeenCalledExactlyOnceWith('Make the door red');
    expect(result.current.phase).toBe('idle');
    expect(result.current.error).toContain('did not finish');
  } finally {
    vi.useRealTimers();
  }
});
