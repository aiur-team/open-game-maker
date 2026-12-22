import { afterEach, describe, expect, it, vi } from 'vitest';

import { chatStreamUrl, reduceMessages, subscribeChat, type StreamedChatMessage } from './stream';

function message(id: string, text: string): StreamedChatMessage {
  return {
    id,
    job_id: 'j_1',
    at: '2026-11-01T09:00:00Z',
    actor: 'agent',
    kind: 'text',
    text,
  };
}

describe('chat stream state', () => {
  afterEach(() => vi.useRealTimers());

  // Ids are random, so sorting by them would put a reply above its question.
  it('keeps the order rows arrived in and replaces a resent message where it stands', () => {
    const question = message('m_b', 'question');
    const reply = message('m_a', 'reply');
    const resent = { ...question, text: 'question, as stored' };
    expect([question, reply, resent].reduce(reduceMessages, [] as StreamedChatMessage[])).toEqual([resent, reply]);
  });

  it('reconciles an opening message even after slow admission', () => {
    const opening = {
      ...message('optimistic-1', 'Hello'),
      actor: 'creator' as const,
      optimistic: true,
      awaitingAdmission: true,
    };
    const stored = { ...message('m_1', 'Hello'), actor: 'creator' as const, at: '2026-11-01T09:00:30Z' };
    expect(reduceMessages([opening], stored)).toEqual([stored]);
    const skewedClock = { ...stored, at: '2026-11-01T08:59:00Z' };
    expect(reduceMessages([opening], skewedClock)).toEqual([skewedClock]);
    expect(reduceMessages([opening], { ...stored, job_id: 'j_other' })).toHaveLength(2);
    const long = { ...opening, text: 'x'.repeat(4100) };
    const truncated = { ...stored, text: 'x'.repeat(4000) };
    expect(reduceMessages([long], truncated)).toEqual([truncated]);
    const full = { ...stored, text: long.text };
    expect(reduceMessages([long], full)).toEqual([full]);
  });

  it('does not restore an opening row if its stored row arrived before admission returned', () => {
    const pending = {
      ...message('optimistic-1', 'Hello'),
      job_id: 'pending:1',
      actor: 'creator' as const,
      optimistic: true,
      awaitingAdmission: true,
    };
    const stored = { ...message('m_1', 'Hello'), actor: 'creator' as const };
    const beforeRetarget = reduceMessages([pending], stored);
    expect(reduceMessages(beforeRetarget, { ...pending, job_id: 'j_1' })).toEqual([stored]);
  });

  it('reconnects from the last received SSE sequence', () => {
    vi.useFakeTimers();
    const sources: FakeEventSource[] = [];
    const makeEventSource = vi.fn((url: string) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source as unknown as EventSource;
    });
    const stop = subscribeChat('j_1', 0, vi.fn(), makeEventSource);

    sources[0].message(message('m_a', 'first'), '3');
    sources[0].messageRaw('{', '9');
    sources[0].onerror?.(new Event('error'));
    vi.advanceTimersByTime(1_000);

    sources[1].onerror?.(new Event('error'));
    vi.advanceTimersByTime(1_999);

    expect(makeEventSource).toHaveBeenNthCalledWith(1, chatStreamUrl('j_1', 0));
    expect(makeEventSource).toHaveBeenNthCalledWith(2, chatStreamUrl('j_1', 3));
    expect(makeEventSource).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(makeEventSource).toHaveBeenNthCalledWith(3, chatStreamUrl('j_1', 3));
    stop();
  });

  it('distinguishes replay from new replies using the server boundary, including after reconnect', () => {
    vi.useFakeTimers();
    const sources: FakeEventSource[] = [];
    const received = vi.fn();
    const stop = subscribeChat('j_1', 0, received, (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source as unknown as EventSource;
    });
    sources[0]!.boundary(4);
    sources[0]!.message(message('old', 'History'), '4');
    sources[0]!.message(message('new', 'Fresh'), '5');
    sources[0]!.onerror?.(new Event('error'));
    vi.advanceTimersByTime(1000);
    sources[1]!.boundary(6);
    sources[1]!.message(message('during-disconnect', 'Fresh too'), '6');
    expect(received.mock.calls.map((call) => call[2])).toEqual([false, true, true]);
    stop();
  });
});

class FakeEventSource {
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly close = vi.fn();
  private listeners = new Map<string, (event: Event) => void>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.set(type, typeof listener === 'function' ? listener : (event) => listener.handleEvent(event));
  }

  boundary(sequence: number) {
    this.listeners.get('replay-boundary')?.(new MessageEvent('replay-boundary', { data: String(sequence) }));
  }

  message(value: StreamedChatMessage, lastEventId: string) {
    this.listeners.get('message')?.(new MessageEvent('message', { data: JSON.stringify(value), lastEventId }));
  }

  messageRaw(data: string, lastEventId: string) {
    this.listeners.get('message')?.(new MessageEvent('message', { data, lastEventId }));
  }
}
