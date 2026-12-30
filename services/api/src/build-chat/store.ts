import { randomUUID } from 'node:crypto';

import type { BlobHash } from '@ogm/blob-store';
import { BuildChatMessage, type ChatAttachment, type ChatCommand, type CommandReview } from '@ogm/contracts';
import { withoutVoiceDirections } from '@ogm/contracts/voice-directions';
import type { Sqlite } from '@ogm/db';

import { likedNothing } from '../reviews/review-answer.js';

export type ChatActor = BuildChatMessage['actor'];
export type ChatKind = BuildChatMessage['kind'];
export type MirrorState = 'pending' | 'sent' | 'failed';

export type ChatRow = {
  seq: number;
  id: string;
  jobId: string;
  at: string;
  actor: ChatActor;
  kind: ChatKind;
  text: string | null;
  mediaHash: BlobHash | null;
  posterHash: BlobHash | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  commandJson: string | null;
  aiurTicket: string | null;
  aiurEventId: number | null;
  aiurTopic: string | null;
  mirrorState: MirrorState | null;
  spoken: 1 | null;
};

export type StoredMedia = { hash: BlobHash; posterHash?: BlobHash; width: number; height: number; durationMs?: number };

export type NewChatRow = {
  id?: string;
  jobId: string;
  at?: string;
  actor: ChatActor;
  kind: ChatKind;
  text?: string;
  media?: StoredMedia;
  command?: StoredCommand;
  aiur?: { ticket: string; eventId?: number; topic?: string };
  mirrorState?: MirrorState;
  spoken?: true;
};

export type StoredCommand = ChatCommand & {
  command_id?: string;
  version?: number;
  // A decision mirrored from aiur: who it is for, and its short topic (see commands/audience.ts).
  audience?: 'creator';
  summary?: string;
  // A product question (#612): it waits in its game's queue for a voice session instead of showing in the deck.
  text_only?: true;
  // A creator's change to a non-design Command after aiur took its answer (#597): the answer that now stands and how
  // many changes there were. Kept apart from `option_id`, which the poller keeps equal to aiur's answer.
  corrected_option_id?: string;
  corrections?: number;
  // The draft answer's displayed revision remains stable if Aiur later enriches the request.
  answer_version?: number;
  answer_origin?: 'player' | 'skip' | 'default' | 'unknown';
};

// Resolves a blob hash for command media that still uses URL-shaped payloads.
export type MediaSigner = (hash: BlobHash) => Promise<string>;

const columns = `
  seq, id, job_id AS jobId, at, actor, kind, text,
  media_hash AS mediaHash, poster_hash AS posterHash, width, height, duration_ms AS durationMs,
  command_json AS commandJson, aiur_ticket AS aiurTicket, aiur_event_id AS aiurEventId,
  aiur_topic AS aiurTopic, mirror_state AS mirrorState, spoken
`;

export function newMessageId(): string {
  return `m_${randomUUID()}`;
}

// Append-only. A duplicate `id` or a duplicate `(job, aiur event id)` is ignored: `inserted` is false and `row` is the
// row already stored under that id (or null when only the event id collided).
export function insertChatRow(sqlite: Sqlite, input: NewChatRow): { row: ChatRow | null; inserted: boolean } {
  const id = input.id ?? newMessageId();
  const result = sqlite
    .prepare(
      `INSERT INTO build_chat_messages
       (id, job_id, at, actor, kind, text, media_hash, poster_hash, width, height, duration_ms,
        command_json, aiur_ticket, aiur_event_id, aiur_topic, mirror_state, spoken)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .run(
      id,
      input.jobId,
      input.at ?? new Date().toISOString(),
      input.actor,
      input.kind,
      input.text ?? null,
      input.media?.hash ?? null,
      input.media?.posterHash ?? null,
      input.media?.width ?? null,
      input.media?.height ?? null,
      input.media?.durationMs ?? null,
      input.command === undefined ? null : JSON.stringify(input.command),
      input.aiur?.ticket ?? null,
      input.aiur?.eventId ?? null,
      input.aiur?.topic ?? null,
      input.mirrorState ?? null,
      input.spoken ? 1 : null,
    );
  return { row: getChatRow(sqlite, id), inserted: result.changes > 0 };
}

export function getChatRow(sqlite: Sqlite, id: string): ChatRow | null {
  return (sqlite.prepare(`SELECT ${columns} FROM build_chat_messages WHERE id = ?`).get(id) as ChatRow) ?? null;
}

export function parseCommand(row: ChatRow): StoredCommand | null {
  return row.commandJson === null ? null : (JSON.parse(row.commandJson) as StoredCommand);
}

// The option that stands as the Command's answer: the creator's change, else aiur's answer. None stands when the review
// liked nothing; rows stored before #4850 still carry the recommended option beside such a review.
export function standingOption(command: StoredCommand): string | undefined {
  return command.corrected_option_id ?? (likedNothing(command.review) ? undefined : command.option_id);
}

// Whether the creator answered by turning every option down. An answer from elsewhere without an option does not count.
export function pickedNothing(command: StoredCommand): command is StoredCommand & { review: CommandReview } {
  return command.status === 'answered' && command.corrected_option_id === undefined && likedNothing(command.review);
}

// The Command as a chat card shows it: with the standing answer, and without a review that a later choice replaced.
function shownCommand(commandJson: string): StoredCommand {
  const { option_id: _answered, review, ...command } = JSON.parse(commandJson) as StoredCommand;
  const standing = standingOption({ ...command, option_id: _answered, review });
  const replaced = command.corrected_option_id !== undefined && likedNothing(review);
  return {
    ...command,
    ...(standing === undefined ? {} : { option_id: standing }),
    ...(review === undefined || replaced ? {} : { review }),
  };
}

const commandQueries = new WeakMap<Sqlite, ReturnType<Sqlite['prepare']>>();
const gameCommandQueries = new WeakMap<Sqlite, ReturnType<Sqlite['prepare']>>();

// The background loops read every job's Commands on each pass, so compile the query once per database.
export function listCommands(sqlite: Sqlite, jobId: string): ChatRow[] {
  let query = commandQueries.get(sqlite);
  if (!query) {
    query = sqlite.prepare(
      `SELECT ${columns} FROM build_chat_messages WHERE job_id = ? AND kind = 'command' ORDER BY seq ASC`,
    );
    commandQueries.set(sqlite, query);
  }
  return query.all(jobId) as ChatRow[];
}

// Review-ready scans cover a game's full history. Fetching one job at a time made an idle pass issue almost one
// thousand SQLite calls on the production-sized fixture, even though nearly every completed job had no Command.
export function listCommandsForGame(sqlite: Sqlite, gameId: string): ChatRow[] {
  let query = gameCommandQueries.get(sqlite);
  if (!query) {
    query = sqlite.prepare(
      `SELECT
         messages.seq, messages.id, messages.job_id AS jobId, messages.at, messages.actor, messages.kind, messages.text,
         messages.media_hash AS mediaHash, messages.poster_hash AS posterHash, messages.width, messages.height,
         messages.duration_ms AS durationMs, messages.command_json AS commandJson, messages.aiur_ticket AS aiurTicket,
         messages.aiur_event_id AS aiurEventId, messages.aiur_topic AS aiurTopic,
         messages.mirror_state AS mirrorState, messages.spoken
       FROM build_chat_messages AS messages
       INNER JOIN jobs ON jobs.id = messages.job_id
       WHERE jobs.game_id = ? AND messages.kind = 'command'
       ORDER BY messages.seq ASC`,
    );
    gameCommandQueries.set(sqlite, query);
  }
  return query.all(gameId) as ChatRow[];
}

export function findCommand(sqlite: Sqlite, jobId: string, identifier: string): ChatRow | null {
  return (
    listCommands(sqlite, jobId).find((row) => {
      const command = parseCommand(row);
      return row.id === identifier || command?.command_id === identifier || command?.decision_id === identifier;
    }) ?? null
  );
}

export function shownInChat(row: ChatRow): boolean {
  // Older draft polls stored every transcript role as agent text under an unhyphenated hash.
  if (
    row.jobId.startsWith('draft:') &&
    row.actor === 'agent' &&
    row.kind === 'text' &&
    /^m_[0-9a-f]{32}$/u.test(row.id)
  )
    return false;
  // A product question (#612) waits for a voice session, so the chat leaves its row out.
  return parseCommand(row)?.text_only !== true;
}

// Spoken replies saved before #3654 still hold the voice's directions. Only the shape of their id sets them apart from
// written replies. A task's reply, which has its turn's id, can have the same shape, and so can one New Game reply in
// 256. The date leaves time for #3654 to go live: no spoken reply saved after it needs this.
const SPOKEN_REPLY_ID = /^m_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/u;
const SAVED_WITHOUT_DIRECTIONS_SINCE = '2027-01-01';

export function shownText(sqlite: Sqlite, { id, at, actor, kind, text }: ChatRow): string | null {
  const spoken = actor === 'agent' && kind === 'text' && SPOKEN_REPLY_ID.test(id);
  if (!spoken || !text?.includes('[') || at >= SAVED_WITHOUT_DIRECTIONS_SINCE) return text;
  const written = sqlite.prepare('SELECT 1 FROM game_conversation_turns WHERE id = ?').get(id.slice(2));
  return written ? text : withoutVoiceDirections(text);
}

export function listSince(sqlite: Sqlite, jobId: string, since: number, limit = 200): ChatRow[] {
  return sqlite
    .prepare(`SELECT ${columns} FROM build_chat_messages WHERE job_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`)
    .all(jobId, since, limit) as ChatRow[];
}

export function listRecent(sqlite: Sqlite, jobId: string, limit = 200): ChatRow[] {
  const rows = sqlite
    .prepare(`SELECT ${columns} FROM build_chat_messages WHERE job_id = ? ORDER BY seq DESC LIMIT ?`)
    .all(jobId, limit) as ChatRow[];
  return rows.reverse();
}

export function latestSequence(sqlite: Sqlite, jobId: string): number {
  const row = sqlite.prepare('SELECT MAX(seq) AS seq FROM build_chat_messages WHERE job_id = ?').get(jobId) as {
    seq: number | null;
  };
  return row.seq ?? 0;
}

export function markMirror(sqlite: Sqlite, id: string, state: MirrorState): void {
  sqlite.prepare('UPDATE build_chat_messages SET mirror_state = ? WHERE id = ?').run(state, id);
}

export function pendingMirrors(sqlite: Sqlite, jobId: string): ChatRow[] {
  return sqlite
    .prepare(`SELECT ${columns} FROM build_chat_messages WHERE job_id = ? AND mirror_state = 'pending' ORDER BY seq`)
    .all(jobId) as ChatRow[];
}

// The text of the job's latest aiur phase row, so a restart does not repeat it.
export function lastPhase(sqlite: Sqlite, jobId: string): string | null {
  const row = sqlite
    .prepare(`SELECT text FROM build_chat_messages WHERE job_id = ? AND aiur_topic = 'phase' ORDER BY seq DESC LIMIT 1`)
    .get(jobId) as { text: string | null } | undefined;
  return row?.text ?? null;
}

// OGM-082 correlates and answers commands. The row moves to the end of the job's sequence so `since` readers and
// the stream deliver it again; clients replace a row whose id they already hold.
export function updateCommand(sqlite: Sqlite, id: string, patch: Partial<StoredCommand>): ChatRow | null {
  return sqlite.transaction(() => {
    const row = getChatRow(sqlite, id);
    if (row?.commandJson == null) return null;
    const command = { ...(JSON.parse(row.commandJson) as StoredCommand), ...patch };
    const { next } = sqlite.prepare('SELECT max(seq) + 1 AS next FROM build_chat_messages').get() as { next: number };
    sqlite
      .prepare('UPDATE build_chat_messages SET command_json = ?, seq = ? WHERE id = ?')
      .run(JSON.stringify(command), next, id);
    sqlite.prepare("UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = 'build_chat_messages'").run(next);
    return getChatRow(sqlite, id);
  })();
}

export async function toMessage(
  row: ChatRow,
  origin: string,
  attachments: ChatAttachment[] = [],
): Promise<BuildChatMessage> {
  const blobUrl = (hash: string) => new URL(`/blobs/sha256/${hash.slice(7)}`, origin).href;
  const media =
    row.mediaHash === null || row.width === null || row.height === null
      ? undefined
      : {
          id: row.mediaHash,
          url: blobUrl(row.mediaHash),
          ...(row.posterHash === null ? {} : { poster_id: row.posterHash, poster: blobUrl(row.posterHash) }),
          width: row.width,
          height: row.height,
          ...(row.durationMs === null ? {} : { duration_ms: row.durationMs }),
        };
  return BuildChatMessage.parse({
    id: row.id,
    job_id: row.jobId,
    at: row.at,
    actor: row.actor,
    kind: row.kind,
    ...(row.text === null ? {} : { text: row.text }),
    ...(row.spoken === null ? {} : { spoken: true }),
    ...(media === undefined ? {} : { media }),
    ...(row.commandJson === null ? {} : { command: shownCommand(row.commandJson) }),
    ...(attachments.length === 0 ? {} : { attachments }),
    ...(row.aiurTicket === null
      ? {}
      : {
          aiur: {
            ticket: row.aiurTicket,
            ...(row.aiurEventId === null ? {} : { event_id: row.aiurEventId }),
            ...(row.aiurTopic === null ? {} : { topic: row.aiurTopic }),
          },
        }),
  });
}
