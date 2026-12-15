import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useThreadStore, type ThreadMessage } from './thread';
import { startExecutorVoiceSession } from './voice-session';

const speech = vi.hoisted(() => ({ enqueueSpeech: vi.fn(), cancelSpeech: vi.fn() }));
vi.mock('../voice-preferences/speech-queue', () => speech);
const playback = { onEnd: vi.fn(), onError: vi.fn() };

const customer = 'u_owner';
const reply = (pos: number, text: string): ThreadMessage => ({
  id: `pos_${pos}`,
  pos,
  role: 'executor',
  text,
  attachments: [],
});
const request: ThreadMessage = {
  id: 'pos_3',
  pos: 3,
  request_id: 5,
  role: 'operator',
  text: 'Please adjust the button.',
  attachments: [],
};
const queued = { type: 'delivery', v: 1, draft_id: 'turn', request_id: 5, status: 'queued', pointed: true } as const;

beforeEach(() => {
  vi.clearAllMocks();
  useThreadStore.setState({ owner: customer, journal: [reply(1, 'Old reply')], after: 1, loaded: true });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});

afterEach(() => vi.restoreAllMocks());

it('speaks only new Executor replies after the acknowledged operator turn reaches the journal', () => {
  const onPointDelivered = vi.fn();
  const onClose = vi.fn();
  const session = startExecutorVoiceSession(customer, vi.fn(), onPointDelivered, onClose, playback);
  try {
    const prior = [...useThreadStore.getState().journal, reply(2, 'Previous request finished')];
    useThreadStore.setState({ journal: prior, after: 2 });
    session.delivered({ ...queued, status: 'failed' });
    expect(onPointDelivered).not.toHaveBeenCalled();
    session.delivered(queued);
    expect(onPointDelivered).toHaveBeenCalledOnce();
    expect(speech.enqueueSpeech).not.toHaveBeenCalled();

    const journal = [...prior, request, reply(4, 'I adjusted the button.')];
    useThreadStore.setState({ owner: 'u_other', journal });
    expect(speech.enqueueSpeech).not.toHaveBeenCalled();
    useThreadStore.setState({ owner: customer, journal, after: 4 });
    expect(speech.enqueueSpeech).toHaveBeenCalledExactlyOnceWith(
      expect.any(Symbol),
      'I adjusted the button.',
      playback,
    );
    useThreadStore.setState({ journal: [...journal] });
    expect(speech.enqueueSpeech).toHaveBeenCalledOnce();
  } finally {
    session.close();
  }
  useThreadStore.setState({ journal: [...useThreadStore.getState().journal, reply(5, 'A late reply')] });
  expect(speech.enqueueSpeech).toHaveBeenCalledOnce();
  expect(speech.cancelSpeech).toHaveBeenCalledExactlyOnceWith(speech.enqueueSpeech.mock.calls[0]?.[0]);
  expect(onClose).toHaveBeenCalledOnce();
});

it('speaks a reply that reached the journal before the delivery receipt', () => {
  const session = startExecutorVoiceSession(customer, vi.fn(), vi.fn(), vi.fn(), playback);
  try {
    useThreadStore.setState({ journal: [request, reply(4, 'New reply')], after: 4 });
    session.delivered({ type: 'delivery', v: 1, draft_id: 'turn', status: 'delivered', message_pos: 3 });
    expect(speech.enqueueSpeech).toHaveBeenCalledExactlyOnceWith(expect.any(Symbol), 'New reply', playback);
  } finally {
    session.close();
  }
});

it('keeps replies to a queued turn when a later turn is delivered before polling', () => {
  const session = startExecutorVoiceSession(customer, vi.fn(), vi.fn(), vi.fn(), playback);
  try {
    session.delivered(queued);
    const later = { ...request, id: 'pos_5', pos: 5, request_id: 6, text: 'And the other button.' };
    session.sent(later, 1);
    useThreadStore.setState({
      journal: [request, reply(4, 'First reply'), later, reply(6, 'Second reply')],
      after: 6,
    });
    expect(speech.enqueueSpeech.mock.calls.map(([, text]) => text)).toEqual(['First reply', 'Second reply']);
  } finally {
    session.close();
  }
});

it('anchors a receipt when the journal omits the queued request id', () => {
  const session = startExecutorVoiceSession(customer, vi.fn(), vi.fn(), vi.fn(), playback);
  const marker = '89abcd01234567ef';
  try {
    session.delivered({ ...queued, turn_marker: marker });
    useThreadStore.setState({
      after: 6,
      journal: [
        { ...request, request_id: null },
        reply(4, 'Reply to earlier identical words'),
        {
          ...request,
          id: 'pos_5',
          pos: 5,
          request_id: null,
          text: `${request.text}\n\n[Sent from Open Game Maker: two-way voice, turn ${marker}, screen /all]`,
        },
        reply(6, 'Reply to this call'),
      ],
    });
    expect(speech.enqueueSpeech).toHaveBeenCalledExactlyOnceWith(expect.any(Symbol), 'Reply to this call', playback);
  } finally {
    session.close();
  }
});

it('uses the typed send boundary when a legacy journal omits its request id', () => {
  const session = startExecutorVoiceSession(customer, vi.fn(), vi.fn(), vi.fn(), playback);
  try {
    const earlier = { ...request, request_id: null };
    useThreadStore.setState({ journal: [earlier, reply(4, 'Earlier reply')], after: 4 });
    session.sent({ ...request, pos: null, delivery: 'queued' }, 4);
    expect(speech.enqueueSpeech).not.toHaveBeenCalled();
    const accepted = {
      ...earlier,
      id: 'pos_5',
      pos: 5,
      text: `${request.text}\n\n[Sent from Open Game Maker: screen /all]`,
    };
    const journal = [earlier, reply(4, 'Earlier reply'), accepted, reply(6, 'Typed reply')];
    useThreadStore.setState({ journal, after: 6 });
    session.delivered(queued);
    useThreadStore.setState({ journal: [...journal] });
    expect(speech.enqueueSpeech).toHaveBeenCalledExactlyOnceWith(expect.any(Symbol), 'Typed reply', playback);
  } finally {
    session.close();
  }
});
