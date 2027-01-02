import { useLayoutEffect, useRef, useState } from 'react';

import { speechProgress } from '../voice-preferences/speech-queue';

export type ReplyPlayback = () => { played: number; received: number } | undefined;

// A reply's audio is at least this long while it is still arriving, so early frames don't light the whole caption.
const CHARS_PER_SECOND = 15;
// A reply's text can arrive just before its first audio frame.
const AUDIO_WAIT_MS = 1500;
// Speech faster than the estimate leaves words dim once the audio has all played.
const DRAINED_MS = 500;
const TICK_MS = 100;

interface Reply {
  id: string;
  since: number;
  offset: number;
  heard: boolean;
  done: boolean;
  /** Seconds of the current audio run that belonged to an earlier reply. */
  earlier: number;
  drainedAt?: number;
}

/** While the newest agent reply is being spoken, how many characters of its caption have been heard. */
export function useSpokenCaption(
  turns: readonly { id: string; speaker: 'user' | 'assistant'; text: string }[],
  playback: ReplyPlayback | undefined,
): { id: string; offset: number } | undefined {
  const [spoken, setSpoken] = useState<{ id: string; offset: number }>();
  // A reply already on screen when the view opens has no audio to wait for.
  const [opened] = useState(() => new Set(turns.map((turn) => turn.id)));
  const reply = useRef<Reply>(undefined);

  useLayoutEffect(() => {
    const latest = [...turns].reverse().find((turn) => turn.speaker === 'assistant');
    if (!playback || !latest) return;
    if (reply.current?.id !== latest.id) {
      const heard = opened.has(latest.id);
      const audio = heard ? undefined : playback();
      reply.current = {
        id: latest.id,
        since: Date.now(),
        offset: 0,
        heard,
        done: false,
        earlier: audio && audio.played >= audio.received ? audio.received : 0,
      };
    }
    const state = reply.current;
    const update = () => {
      // With no reply audio (the game's own chat), the browser reading the reply aloud.
      const run = state.done ? undefined : (playback() ?? speechProgress(latest.text));
      // A shorter run than the earlier reply's is a new one.
      if (run && run.received < state.earlier) state.earlier = 0;
      let drained = false;
      if (run && run.received > state.earlier) {
        const played = run.played - state.earlier;
        const received = run.received - state.earlier;
        const seconds = Math.max(received, latest.text.length / CHARS_PER_SECOND);
        state.offset = Math.max(state.offset, Math.floor((latest.text.length * played) / seconds));
        state.heard = true;
        state.drainedAt = played >= received ? (state.drainedAt ?? Date.now()) : undefined;
        drained = state.drainedAt !== undefined && Date.now() - state.drainedAt >= DRAINED_MS;
      } else if (state.heard || Date.now() - state.since >= AUDIO_WAIT_MS) {
        // Once lit, a caption stays lit.
        state.done = true;
      }
      const offset = state.done || drained ? undefined : state.offset;
      setSpoken((previous) => {
        if (offset === undefined) return undefined;
        return previous?.id === state.id && previous.offset === offset ? previous : { id: state.id, offset };
      });
    };
    update();
    const interval = window.setInterval(update, TICK_MS);
    return () => window.clearInterval(interval);
  }, [turns, playback, opened]);

  return spoken;
}
