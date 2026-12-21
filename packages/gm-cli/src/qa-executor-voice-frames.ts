import { tallyFrames } from './qa-voice-e2e.js';

type Browser = Awaited<ReturnType<(typeof import('@ogm/gm-verify'))['launch']>>;
type Page = Awaited<ReturnType<Browser['newPage']>>;
export const MESSAGE_PATH = '/api/v1/me/executor/thread/messages';
export type JournalTurn = {
  id: string;
  pos?: number | null;
  request_id?: number | null;
  role: string;
  text: string;
};
const TURN_MARKER = /\n+\[Sent from Open Game Maker: two-way voice, turn ([a-f0-9]{16})(?:, [^\]\n]+)?\]\s*$/u;

export function watchExecutorPage(
  page: Page,
  turns: Map<string, JournalTurn>,
  frames: string[],
  dictationSockets: string[][],
) {
  let threadSource: 'ogm' | 'unknown' = 'unknown';
  page.on('response', async (response) => {
    if (response.request().method() !== 'GET' || !response.ok()) return;
    const path = new URL(response.url()).pathname;
    if (path === '/api/v1/me/executor/thread') {
      const body = (await response.json().catch(() => null)) as { source?: unknown } | null;
      threadSource = body?.source === 'ogm' ? 'ogm' : 'unknown';
      return;
    }
    if (path !== MESSAGE_PATH) return;
    const body = (await response.json().catch(() => null)) as { messages?: JournalTurn[] } | null;
    for (const turn of body?.messages ?? []) turns.set(turn.id, turn);
  });
  page.on('websocket', (socket) => {
    if (!socket.url().includes('/ws/voice')) return;
    const dictation = new URL(socket.url()).searchParams.get('mode') === 'dictate' ? ([] as string[]) : undefined;
    if (dictation) dictationSockets.push(dictation);
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string') (dictation ?? frames).push(payload);
    });
  });
  return { threadSource: () => threadSource };
}

function hasFrame(frames: readonly string[], matches: (frame: Record<string, unknown>) => boolean): boolean {
  return frames.some((raw) => {
    try {
      const frame: unknown = JSON.parse(raw);
      return Boolean(frame && typeof frame === 'object' && matches(frame as Record<string, unknown>));
    } catch {
      return false;
    }
  });
}

export function hasExecutorHandshake(frames: readonly string[]): boolean {
  return hasFrame(
    frames,
    ({ v, type, state, capabilities }) =>
      v === 1 &&
      type === 'state' &&
      state === 'listening' &&
      capabilities !== null &&
      typeof capabilities === 'object' &&
      'text' in capabilities &&
      capabilities.text === true,
  );
}

function deliveredTurn(frames: readonly string[], turn: JournalTurn): boolean {
  return hasFrame(
    frames,
    ({ type, status, request_id, message_pos, turn_marker }) =>
      type === 'delivery' &&
      (status === 'delivered' || status === 'queued') &&
      ((typeof message_pos === 'number' && message_pos === turn.pos) ||
        (typeof request_id === 'number' && request_id === turn.request_id) ||
        (typeof turn_marker === 'string' && turn_marker === TURN_MARKER.exec(turn.text)?.[1])),
  );
}

export function executorRoundTrip(
  frames: readonly string[],
  turns: readonly JournalTurn[],
  displayedReplies: readonly string[],
  spoken: readonly string[],
  replyMarker: string,
): boolean {
  const normalize = (text: string) =>
    text
      .toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const tally = tallyFrames(frames);
  if (tally.errors.length) return false;
  const transcripts = tally.finalTranscripts.map(normalize);
  const creator = turns.find(
    (turn) =>
      turn.role === 'operator' &&
      deliveredTurn(frames, turn) &&
      transcripts.some(
        (expected) =>
          /\bhello can you hear me\b/u.test(expected) && ` ${normalize(turn.text)} `.includes(` ${expected} `),
      ),
  );
  if (creator?.pos == null) return false;
  const position = creator.pos;
  // The shared reader sends one utterance per sentence. Check the sequence rather than a single matching word.
  const completedSpeech = normalize(spoken.join(' '));
  return turns.some((reply) => {
    if (reply.role !== 'executor' || (reply.pos ?? 0) <= position) return false;
    const expected = normalize(reply.text);
    return (
      ` ${expected} `.includes(` ${normalize(replyMarker)} `) &&
      displayedReplies.some((displayed) => normalize(displayed) === expected) &&
      ` ${completedSpeech} `.includes(` ${expected} `)
    );
  });
}
