import type { OpenExecutorVoice } from '../build-chat/voice';
import { cancelSpeech, enqueueSpeech } from '../voice-preferences/speech-queue';
import { shownText, useThreadStore, type ThreadMessage } from './thread';

const TURN_MARKER = /\n+\[Sent from Open Game Maker: two-way voice, turn ([a-f0-9]{16})(?:, [^\]\n]+)?\]\s*$/u;

/** Read from the same journal shown in the thread, starting after this call's first delivered turn. */
export function startExecutorVoiceSession(
  creatorId: string,
  point: ReturnType<OpenExecutorVoice>['point'],
  onPointDelivered: () => void,
  onClose: () => void,
  playback: Parameters<OpenExecutorVoice>[0],
): Omit<ReturnType<OpenExecutorVoice>, 'hasPendingPoint'> & { sent(message: ThreadMessage, after: number): void } {
  const owner = Symbol('Executor voice');
  const initial = useThreadStore.getState();
  const baseline = initial.owner === creatorId ? initial.after : 0;
  const anchors: Array<(message: ThreadMessage) => boolean> = [];
  let cursor: number | undefined;
  let closed = false;

  const read = (state: ReturnType<typeof useThreadStore.getState>) => {
    if (closed || state.owner !== creatorId) return;
    if (cursor === undefined && anchors.length) {
      cursor = state.journal.find((message) => anchors.some((matches) => matches(message)))?.pos ?? undefined;
      if (cursor !== undefined) anchors.length = 0;
    }
    if (cursor === undefined) return;
    for (const message of state.journal) {
      if (message.pos == null || message.pos <= cursor) continue;
      cursor = message.pos;
      const text = message.text.trim();
      if (message.role !== 'executor' || !text) continue;
      if (!document.hidden) enqueueSpeech(owner, text, playback);
    }
  };
  const accept = (pos: number | null | undefined, after: number, matches: (message: ThreadMessage) => boolean) => {
    if (closed || cursor !== undefined) return;
    const position = pos != null && pos > after ? pos : undefined;
    if (position !== undefined && anchors.length === 0) {
      cursor = position;
    } else {
      // An earlier queued turn may reach the journal before this delivered one.
      anchors.push(
        (message) =>
          message.role === 'operator' &&
          (message.pos ?? 0) > after &&
          (position === undefined ? matches(message) : message.pos === position),
      );
    }
    read(useThreadStore.getState());
  };
  const unsubscribe = useThreadStore.subscribe(read);
  useThreadStore.setState({ voice: true });
  return {
    point,
    delivered(frame) {
      if (closed || (frame.status !== 'delivered' && frame.status !== 'queued')) return;
      if (frame.pointed === true) onPointDelivered();
      const requestId = typeof frame.request_id === 'number' ? frame.request_id : undefined;
      const marker = typeof frame.turn_marker === 'string' ? frame.turn_marker : undefined;
      const pos = typeof frame.message_pos === 'number' ? frame.message_pos : undefined;
      if (requestId === undefined && marker === undefined && (pos === undefined || pos <= baseline)) return;
      accept(
        pos,
        baseline,
        (message) =>
          (requestId !== undefined && message.request_id === requestId) ||
          (marker !== undefined && message.request_id == null && TURN_MARKER.exec(message.text)?.[1] === marker),
      );
    },
    sent(receipt, after) {
      const requestId = receipt.request_id;
      const text = shownText(receipt);
      const boundary = Math.max(baseline, after);
      if (requestId == null && (receipt.pos == null || receipt.pos <= boundary)) return;
      accept(
        receipt.pos,
        boundary,
        (message) =>
          (requestId != null && message.request_id === requestId) ||
          // Older daemons omit the request ID from the journal. Match the text as the thread does for pending sends.
          (message.request_id == null && shownText(message) === text),
      );
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      useThreadStore.setState({ voice: false });
      cancelSpeech(owner);
      onClose();
    },
  };
}
