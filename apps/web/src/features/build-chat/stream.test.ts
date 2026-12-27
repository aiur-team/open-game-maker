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

  const at = (sequence: number, row: StreamedChatMessage) => ({ ...row, sequence });
  const rows = (...incoming: StreamedChatMessage[]) => incoming.reduce(reduceMessages, [] as StreamedChatMessage[]);
  const ids = (...incoming: StreamedChatMessage[]) => rows(...incoming).map(({ id }) => id);

  // Ids are random, and the answer to a send can overtake the stream, so only the stream's number orders rows.
  it('orders rows by their number and keeps a row without one at the end until it gets one', () => {
    const sent = { ...message('m_b', 'question'), actor: 'creator' as const };
    const line = at(1, message('m_c', 'said before the question'));
    expect(ids(sent, line)).toEqual(['m_c', 'm_b']);
    expect(ids(sent, line, at(2, sent), at(3, message('m_a', 'reply')))).toEqual(['m_c', 'm_b', 'm_a']);
    expect(ids(at(2, sent), line)).toEqual(['m_c', 'm_b']);
  });

  it('keeps one row, with its first number, for a message that is sent again', () => {
    const question = message('m_b', 'question');
    const reply = at(2, message('m_a', 'reply'));
    const stored = { ...question, text: 'question, as stored' };
    expect(rows(at(1, question), reply, at(3, stored))).toEqual([at(1, stored), reply]);
    expect(rows(at(1, question), reply, stored)).toEqual([at(1, stored), reply]);
  });

  it('places a command that was numbered anew by its time', () => {
    const line = (sequence: number, id: string, minute: number) =>
      at(sequence, { ...message(id, id), at: `2026-11-01T09:0${minute}:00Z` });
    const answered = { ...line(9, 'card', 1), command: {} as NonNullable<StreamedChatMessage['command']> };
    expect(ids(line(1, 'first', 0), line(2, 'later', 2), answered)).toEqual(['first', 'card', 'later']);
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

  it('gives each row its own stream number', () => {
    const received = vi.fn();
    let source!: FakeEventSource;
    const stop = subscribeChat('j_1', 0, received, (url) => (source = new FakeEventSource(url)) as never);
    source.message(message('m_a', 'later'), '7');
    source.message(message('m_b', 'earlier'), '5');
    expect(received.mock.calls.map((call) => call[0].sequence)).toEqual([7, 5]);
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
