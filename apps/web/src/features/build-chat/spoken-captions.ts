import { useLayoutEffect, useRef, useState } from 'react';
import { replyTurnId } from './voice-transcript';

export type ReplyPlayback = (turnId: string) => { played: number; received: number } | undefined;

// A reply's audio is at least this long while it is still arriving, so early frames don't light the whole caption.
const CHARS_PER_SECOND = 15;
// A reply's text can arrive just before its first audio frame.
const AUDIO_WAIT_MS = 1500;
const TICK_MS = 100;

/** For each agent turn still being spoken, how many characters of its caption have been heard. */
export function useSpokenCaptions(
  turns: readonly { id: string; speaker: 'user' | 'assistant'; text: string }[],
  playback: ReplyPlayback | undefined,
): ReadonlyMap<string, number> {
  const [spoken, setSpoken] = useState<ReadonlyMap<string, number>>(() => new Map());
  // Turns already on screen when the view opens have no audio to wait for.
  const [opened] = useState(() => new Set(turns.map((turn) => turn.id)));
  const seen = useRef(new Map<string, { since: number; offset: number; heard: boolean; done: boolean }>());

  useLayoutEffect(() => {
    if (!playback) return;
    const update = () => {
      const next = new Map<string, number>();
      const latest = turns.findLast((turn) => turn.speaker === 'assistant');
      for (const turn of turns) {
        if (turn.speaker !== 'assistant') continue;
        const state = seen.current.get(turn.id) ?? {
          since: Date.now(),
          offset: 0,
          heard: opened.has(turn.id),
          done: false,
        };
        seen.current.set(turn.id, state);
        const turnId = replyTurnId(turn.id);
        // Turns without a wire id share one audio key, so only the newest can claim it.
        const audio = state.done || (!turnId && turn !== latest) ? undefined : playback(turnId);
        if (audio) {
          const seconds = Math.max(audio.received, turn.text.length / CHARS_PER_SECOND);
          state.offset = Math.max(state.offset, Math.floor((turn.text.length * audio.played) / seconds));
          state.heard = true;
          next.set(turn.id, state.offset);
        } else if (state.heard) {
          // Once heard, a caption stays lit even if more audio turns up under its key.
          state.done = true;
        } else if (Date.now() - state.since < AUDIO_WAIT_MS) {
          next.set(turn.id, 0);
        }
      }
      setSpoken((previous) =>
        previous.size === next.size && [...next].every(([id, offset]) => previous.get(id) === offset) ? previous : next,
      );
    };
    update();
    const interval = window.setInterval(update, TICK_MS);
    return () => window.clearInterval(interval);
  }, [turns, playback, opened]);

  return spoken;
}
