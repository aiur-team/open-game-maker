import type { FrameOf } from '@ogm/voice-client';
import type { MemberJob } from '@ogm/contracts';
import type { QueryClient } from '@tanstack/react-query';

import { cancelSpeech, enqueueSpeech } from '../voice-preferences/speech-queue';
import { chatWorkQueryKey, settledConversationReply } from './chat-work';
import { chatLimitLine } from './composer-errors';
import { firstSendRefused } from './game-conversation-refusals';
import type { GameConversationTurn } from './useGameConversation';
import type { Heard } from '../editor/point/trail';

export type GameVoiceCallbacks = {
  onReply(id: string, text: string): void;
  onSpeaking(): void;
  onEnd(): void;
  onError(code: string, message: string): void;
  onAccessLost(): void;
};

export type GameVoiceSession = {
  transcript(frame: FrameOf<'transcript'>): boolean;
  opening(text: string): Promise<void>;
  close(): void;
};

export type OpenGameVoice = (sessionId: string, callbacks: GameVoiceCallbacks) => GameVoiceSession;

type GameVoiceThread = {
  send(message: string, requestId: string, heard?: Heard): Promise<void>;
  observe(listener: (turns: readonly GameConversationTurn[], accessDenied: boolean) => void): () => void;
  /** What became of the settings a reply changes. */
  spoken?(turn: GameConversationTurn): string | undefined;
};

/** The microphone supplies text; the private conversation remains the authoritative agent and work history. */
export function startGameConversationVoice(
  sessionId: string,
  thread: GameVoiceThread,
  callbacks: GameVoiceCallbacks,
  queries: QueryClient,
): GameVoiceSession {
  const owner = Symbol('game conversation voice');
  const requests = new Map<string, { requestId: string; replied: boolean }>();
  let closed = false;
  let lastTurns: readonly GameConversationTurn[] = [];
  /** When each turn's first words were heard, so taps just before them belong to it (#4473). */
  const firstHeard = new Map<string, number>();
  const read = (turns: readonly GameConversationTurn[], accessDenied: boolean) => {
    if (closed) return;
    if (accessDenied) {
      callbacks.onAccessLost();
      return;
    }
    lastTurns = turns;
    for (const entry of requests.values()) {
      if (entry.replied) continue;
      const turn = turns.find((candidate) => candidate.requestId === entry.requestId);
      // One utterance says the reply and what it did, so the line waits for the change.
      if (!turn || turn.changing) continue;
      const job = turn.jobId ? queries.getQueryData<MemberJob | null>(chatWorkQueryKey(turn.jobId)) : undefined;
      const reply = turn.limit ?? settledConversationReply(turn, job);
      if (!reply) continue;
      entry.replied = true;
      callbacks.onReply(entry.requestId, reply);
      if (document.hidden) continue;
      callbacks.onSpeaking();
      enqueueSpeech(owner, [reply, thread.spoken?.(turn)].filter(Boolean).join(' '), {
        onEnd: callbacks.onEnd,
        onError: (code) => callbacks.onError(`game_speech_playback_${code}`, 'Game reply playback failed.'),
      });
    }
  };
  const unsubscribe = thread.observe(read);
  const unsubscribeWork = queries.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.query.queryKey[0] === 'game-conversation-work') read(lastTurns, false);
  });
  const deliver = (key: string, text: string, heard?: Heard) => {
    if (closed || requests.has(key)) return;
    // The provider's identifiers do not need to conform to the chat API's request-id alphabet.
    const requestId = `${sessionId}-${requests.size}`;
    requests.set(key, { requestId, replied: false });
    return thread.send(text, requestId, heard).catch((error: unknown) => {
      // The call and the thread already say that the message waits for the limit.
      if (chatLimitLine(error)) return;
      if (!closed) {
        callbacks.onError('delivery_unknown', 'The voice turn was not acknowledged.');
        if (firstSendRefused(error)) callbacks.onAccessLost();
      }
      throw error;
    });
  };
  return {
    transcript(frame) {
      if (closed) return false;
      const now = Date.now();
      if (typeof frame.turn_id === 'string' && !firstHeard.has(frame.turn_id)) firstHeard.set(frame.turn_id, now);
      if (frame.kind === 'partial' || ['', '…', '...'].includes(frame.text.trim())) return true;
      if (typeof frame.turn_id !== 'string' || !frame.turn_id) {
        callbacks.onError('invalid_transcript', 'The voice host did not identify this turn.');
        return false;
      }
      const key = `spoken:${frame.turn_id}`;
      if (requests.has(key)) return false;
      void deliver(key, frame.text, { from: firstHeard.get(frame.turn_id) ?? now, to: now })?.catch(() => {});
      return true;
    },
    opening(text) {
      return deliver('opening', text) ?? Promise.resolve();
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      unsubscribeWork();
      cancelSpeech(owner);
    },
  };
}
