import { useLayoutEffect, useRef, useState } from 'react';

export type ReplyPlayback = () => { played: number; received: number } | undefined;

// A reply's audio is at least this long while it is still arriving, so early frames don't light the whole caption.
const CHARS_PER_SECOND = 15;
// A reply's text can arrive just before its first audio frame.
const AUDIO_WAIT_MS = 1500;
const TICK_MS = 100;

interface Reply {
  id: string;
  since: number;
  offset: number;
  heard: boolean;
  done: boolean;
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
      reply.current = { id: latest.id, since: Date.now(), offset: 0, heard: opened.has(latest.id), done: false };
    }
    const state = reply.current;
    const update = () => {
      const audio = state.done ? undefined : playback();
      if (audio) {
        const seconds = Math.max(audio.received, latest.text.length / CHARS_PER_SECOND);
        state.offset = Math.max(state.offset, Math.floor((latest.text.length * audio.played) / seconds));
        state.heard = true;
      } else if (state.heard || Date.now() - state.since >= AUDIO_WAIT_MS) {
        // Once lit, a caption stays lit.
        state.done = true;
      }
      const offset = state.done ? undefined : state.offset;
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
