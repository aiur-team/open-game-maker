import { withoutVoiceDirections } from '@ogm/contracts/voice-directions';
import type { ServerFrame } from '@ogm/voice-client';
import type { StreamedChatMessage } from './stream';

const ANONYMOUS_BUILDER_PREFIX = 'anonymous-builder-';

type VoiceTranscript = readonly VoiceTurn[];

export const emptyVoiceTranscript: VoiceTranscript = [];

export interface VoiceTurn {
  id: string;
  speaker: 'user' | 'assistant';
  text: string;
  interim: boolean;
  interimFrom?: number;
  /** The game's agent wrote this reply, so its brackets are words, not voice directions. */
  written?: boolean;
}

export function voiceTurns(transcript: VoiceTranscript): VoiceTurn[] {
  return transcript.flatMap((turn) => {
    const text = turn.speaker === 'assistant' && !turn.written ? withoutVoiceDirections(turn.text) : turn.text;
    return text ? [{ ...turn, text }] : [];
  });
}

function storeTurn(state: VoiceTranscript, previous: VoiceTurn | undefined, turn: VoiceTurn): VoiceTranscript {
  return previous ? state.map((entry) => (entry === previous ? turn : entry)) : [...state, turn];
}

export function reduceVoiceTranscript(state: VoiceTranscript, frame: ServerFrame): VoiceTranscript {
  if (frame.type === 'transcript') {
    const users = state.filter((turn) => turn.speaker === 'user');
    const previous = users.at(-1)?.interim ? users.at(-1) : undefined;
    if (['', '…', '...'].includes(frame.text.trim())) {
      return previous ? state.filter((turn) => turn !== previous) : state;
    }
    return storeTurn(state, previous, {
      id: previous?.id ?? `you-${users.length}`,
      speaker: 'user',
      text: frame.text,
      interim: frame.kind === 'partial',
    });
  }

  if (frame.type !== 'agent_text' && frame.type !== 'interrupted') return state;
  // The API saves the turn's chat row under this id.
  let id = `m_${frame.turn_id}`;
  let previous: VoiceTurn | undefined;
  if (frame.turn_id) {
    previous = state.find((turn) => turn.id === id);
  } else {
    // Providers can omit turn IDs. Only the current unfinished reply can take another frame.
    const anonymous = state.filter((turn) => turn.id.startsWith(ANONYMOUS_BUILDER_PREFIX));
    const latest = anonymous.at(-1);
    previous = latest?.interim ? latest : undefined;
    id = previous?.id ?? `${ANONYMOUS_BUILDER_PREFIX}${anonymous.length}`;
  }
  if (frame.type === 'interrupted') {
    return previous?.interim ? storeTurn(state, previous, { ...previous, interim: false }) : state;
  }

  // The wire sends deltas for partials and the complete (possibly corrected) turn on final.
  const preceding = previous?.text ?? '';
  const text = frame.final ? frame.text : preceding + frame.text;
  const visiblePrefix = withoutVoiceDirections(preceding);
  return storeTurn(state, previous, {
    id,
    speaker: 'assistant',
    text,
    interim: !frame.final,
    ...(frame.written ? { written: true } : {}),
    ...(!frame.final && withoutVoiceDirections(text).startsWith(visiblePrefix)
      ? { interimFrom: visiblePrefix.length }
      : {}),
  });
}

/**
 * The API writes completed voice turns as ordinary chat rows. Keep the local copy until its row is visible.
 * An agent turn has its row's id. The creator's turns arrive without one, so they match by text.
 */
export function unpublishedVoiceTurns(
  turns: VoiceTurn[],
  published: readonly StreamedChatMessage[],
  previousIds: ReadonlySet<string>,
): VoiceTurn[] {
  const key = (actor: string, text: string) => `${actor}:${text.trim().replace(/\s+/g, ' ')}`;
  const rowIds = new Set(published.map(({ id }) => id));
  const turnIds = new Set(turns.map(({ id }) => id));
  const occurrences = new Map<string, number>();
  for (const row of published) {
    if (!row.text || row.kind !== 'text' || row.optimistic || previousIds.has(row.id) || turnIds.has(row.id)) continue;
    const identity = key(row.actor, row.text);
    occurrences.set(identity, (occurrences.get(identity) ?? 0) + 1);
  }
  return turns.filter((turn) => {
    if (rowIds.has(turn.id)) return false;
    if (turn.interim) return true;
    const identity = key(turn.speaker === 'user' ? 'creator' : 'agent', turn.text);
    const count = occurrences.get(identity) ?? 0;
    if (count === 0) return true;
    occurrences.set(identity, count - 1);
    return false;
  });
}
