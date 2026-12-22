/**
 * Seconds of the agent's reply that crossed the voice socket, and that the app started on the speaker. `short`: too few
 * arrived for the words in its caption.
 */
export type ReplyAudio = { received: number; played: number; interrupted?: true; short?: true };

const POLL_MS = 250;
/** Longer than one audio frame, so a late frame is still part of the same reply. */
const QUIET_MS = 3_000;
/** The fake microphone counts only audible buffers of 10 ms or more; anything longer than this is a missing frame. */
const TOLERANCE_SECONDS = 0.1;
/** No reply is spoken this fast: the fastest saved one ran at 4.7 words a second. */
const MAX_WORDS_PER_SECOND = 6;

/** Zero for audio the page cannot be seen to play: silence, or a format it has no rate for. */
function audibleSeconds(format: string, dataB64: string): number {
  const rate = Number(/^pcm_(\d+)$/u.exec(format)?.[1]);
  const pcm = Buffer.from(dataB64, 'base64');
  return rate && pcm.some((byte) => byte !== 0) ? pcm.length / 2 / rate : 0;
}

/**
 * Matches the reply to the creator's first spoken turn with the buffers the app actually started. The reply ends at the
 * next final transcript: a silent creator sends "...", and the agent's prompt after it is a new turn.
 */
export function replyAudio(frames: readonly string[], played: Readonly<Record<string, number>>): ReplyAudio {
  let heardCreator = false;
  let caption = '';
  let interrupted = false;
  const earlierTurns = new Set<string>();
  const earlierAudio = new Set<string>();
  const reply = new Map<string, number>();
  for (const raw of frames) {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!frame) continue;
    if (frame.type === 'transcript' && frame.kind === 'final' && typeof frame.text === 'string') {
      const silent = ['', '…', '...'].includes(frame.text.trim());
      // A finished caption that never got audio ends here too, or the prompt's audio would pass for it.
      if (reply.size || (caption && silent)) break;
      if (!silent) heardCreator = true;
    }
    // The creator is silent now, so nothing should stop the reply. Once stopped, no more of it arrives.
    if (frame.type === 'interrupted' && reply.size) interrupted = true;
    const turn = frame.turn_id;
    if (typeof turn !== 'string') continue;
    if (!heardCreator && turn) earlierTurns.add(turn);
    // ElevenLabs can give caption and audio events different IDs. Use their order after the creator's final transcript.
    const afterCreator = heardCreator && !earlierTurns.has(turn);
    if (
      afterCreator &&
      frame.type === 'agent_text' &&
      frame.final === true &&
      typeof frame.text === 'string' &&
      frame.text.trim()
    ) {
      caption ||= frame.text.trim();
    }
    if (frame.type === 'agent_audio' && typeof frame.format === 'string' && typeof frame.data_b64 === 'string') {
      const key = `${frame.format}:${frame.data_b64}`;
      if (afterCreator) reply.set(key, (reply.get(key) ?? 0) + audibleSeconds(frame.format, frame.data_b64));
      else earlierAudio.add(key);
    }
  }
  const audio: ReplyAudio = { received: 0, played: 0 };
  if (!caption) return audio;
  for (const [key, seconds] of reply) {
    // A buffer shared with the greeting cannot establish which turn played.
    if (earlierAudio.has(key)) continue;
    audio.received += seconds;
    audio.played += played[key] ?? 0;
  }
  if (interrupted) audio.interrupted = true;
  if (audio.received < caption.split(/\s+/u).length / MAX_WORDS_PER_SECOND) audio.short = true;
  return audio;
}

/**
 * Waits until the reply has ended. The wire marks the end of the caption, not of the audio, so the reply is over once
 * several reads in a row find nothing more received or started. Counting reads, not time, keeps a stalled page from
 * looking finished. `timeoutMs` bounds each wait for more audio, not the length of the reply.
 */
export async function waitForReply(read: () => Promise<ReplyAudio>, timeoutMs: number): Promise<ReplyAudio> {
  const quietReads = Math.ceil(Math.min(QUIET_MS, timeoutMs) / POLL_MS);
  let audio = await read();
  let quiet = 0;
  let deadline = Date.now() + timeoutMs;
  while (audio.played > 0 && !audio.short ? quiet < quietReads : Date.now() <= deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const next = await read();
    const progressed = next.received !== audio.received || next.played !== audio.played;
    quiet = progressed ? 0 : quiet + 1;
    if (progressed) deadline = Date.now() + timeoutMs;
    audio = next;
  }
  return audio;
}

/** What is wrong with a reply that has ended, or null when the app played all of it. */
export function replyFailure({ received, played, interrupted, short }: ReplyAudio): string | null {
  if (played <= 0) return 'no finalized reply with matching audio playback after the prompt';
  if (interrupted) return `the reply was interrupted: the app played ${played.toFixed(1)} s`;
  if (played < received - TOLERANCE_SECONDS)
    return `the reply was cut off: the app played ${played.toFixed(1)} s of ${received.toFixed(1)} s`;
  if (short) return `the reply was cut off: only ${received.toFixed(1)} s of audio arrived for its caption`;
  return null;
}
