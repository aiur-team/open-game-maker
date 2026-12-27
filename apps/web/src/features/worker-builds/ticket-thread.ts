import type { GameCommand } from '@ogm/contracts';
import { blobUrl } from '../../lib/blob-url';
import type { Round } from '../../routes/review/RoundReviews';
import type { StreamedChatMessage } from '../build-chat/stream';
import { mediaKindOf } from '../commands-inbox/review';
import type { TicketMessage } from './TicketConversationMessages';
import type { SessionAnsweredCommand } from './useAnsweredReviews';
import type { WorkerReview } from './useWorkerReviews';
import { isRoundVerdictCommand } from './review-command';
import { roundAsks } from './ticket-rounds';

type Row = { kind: string; at: string; item: object };
export type MessageEntry = { kind: 'message'; at: string; item: TicketMessage; key: string };

const time = (at: string) => Date.parse(at) || 0;
/** An open decision stays last, beside the composer, however old it is. */
const isOpen = ({ kind }: { kind: string }) => kind === 'command' || kind === 'review';

/** What a row stands for: its own request, the decision it answered, or the decisions its round asked. */
function decisionsOf(item: object): string[] {
  const { command_id, decision_id, decisionId, taskCommand, round, ...own } = item as Partial<GameCommand> & {
    decisionId?: string;
    taskCommand?: GameCommand;
    round?: Round;
  } & Pick<Round, 'commandIds' | 'decisionIds'>;
  const ids = [command_id, decision_id, decisionId, taskCommand?.command_id, taskCommand?.decision_id];
  return [...ids, ...[own, round].flatMap((asked) => [asked?.commandIds, asked?.decisionIds].flat())].filter(
    (id) => id !== undefined && id !== '',
  ) as string[];
}

/**
 * The task's thread with its build chat's rows. Both hold the worker's progress, at the same time in the same words, so
 * that is said once. While older lines of the thread wait to be read, rows from before them wait too: a row above the
 * oldest line would look like the start of the story.
 */
export function joinBuildChat(
  messages: readonly TicketMessage[],
  rows: readonly StreamedChatMessage[],
  hasOlder: boolean,
): TicketMessage[] {
  const line = (at: string | undefined, text: string | undefined) => `${time(at ?? '')}:${text}`;
  const said = new Set(messages.map(({ at, text }) => line(at, text)));
  const oldest = hasOlder ? time(messages.find(({ at }) => at)?.at ?? '') : 0;
  return [
    ...messages,
    ...rows
      .filter(
        (row) =>
          (row.optimistic || time(row.at) >= oldest) && !(row.kind === 'progress' && said.has(line(row.at, row.text))),
      )
      .map((row) => ({
        id: row.id,
        at: row.at,
        text: row.text ?? '',
        actor: row.actor === 'creator' ? ('creator' as const) : undefined,
        row,
      })),
  ];
}

/**
 * Chat and decisions as one history, oldest first. A message that only repeats a decision keeps the creator's words and
 * leaves the rest to the decision's row; with no row (the ledger did not load) it stays whole.
 */
export function orderThread<T extends Row>(messages: readonly TicketMessage[], rows: T[]): (T | MessageEntry)[] {
  const shown = new Set(
    rows.flatMap(({ kind, item }) =>
      (kind === 'answered' || kind === 'answered-round') && 'id' in item
        ? [String(item.id).replace(/^answer:/u, '')]
        : [],
    ),
  );
  const decided = new Set(rows.flatMap(({ item }) => decisionsOf(item)));
  let at = '';
  const said = messages.flatMap((message, index): MessageEntry[] => {
    at = message.at ?? at;
    const { decision, row } = message;
    // The build chat's own card for a decision gives way to the task's.
    if (row?.command && (decided.has(row.id) || decided.has(row.command.decision_id))) return [];
    const text = decision && shown.has(decision.id) ? (decision.notes ?? message.text) : message.text;
    return text || message.images?.length || row
      ? [{ kind: 'message', at, item: { ...message, text }, key: message.id ?? `${index}` }]
      : [];
  });
  const when = sendTimes(said);
  const stood = (entry: T | MessageEntry) => when.get(entry) ?? time(entry.at);
  return [...rows, ...said].sort((a, b) => Number(isOpen(a)) - Number(isOpen(b)) || stood(a) - stood(b));
}

/**
 * Where the build chat's lines stand in time. They keep the order they were sent in, whatever clock stamped them, and
 * one still waiting for the server stays at the end.
 */
function sendTimes(said: readonly MessageEntry[]): Map<object, number> {
  let latest = 0;
  return new Map(
    said.flatMap((entry): [object, number][] => {
      const { row } = entry.item;
      if (!row) return [];
      if (row.sequence === undefined) return [[entry, Number.MAX_SAFE_INTEGER]];
      latest = Math.max(latest, time(entry.at));
      return [[entry, latest]];
    }),
  );
}

function reviewImageUrl(url: string | undefined): string | undefined {
  if (!url || !/^(?:https?:\/\/|\/(?!\/))/u.test(url)) return undefined;
  const hash = url.match(/\/blobs\/sha256\/([0-9a-f]{64})(?:[?#]|$)/u)?.[1];
  return hash ? blobUrl(`sha256:${hash}`) : url;
}

/** The still that stands for an option: its picture or its clip's poster. */
export function optionImage(option: GameCommand['options'][number] | undefined): string | undefined {
  const media = option?.media;
  if (!media || mediaKindOf(media) === 'audio') return undefined;
  const url = mediaKindOf(media) === 'video' ? media.poster : media.url;
  return reviewImageUrl(url);
}

/** Prefer the picked option's still; otherwise use representative artwork for the request. */
export function decisionImage(answer: SessionAnsweredCommand | undefined, round: Round | undefined) {
  const picked = answer?.review?.optionId ?? answer?.review?.likes[0];
  return (
    optionImage(answer?.command.options.find(({ id }) => id === picked)) ??
    answer?.command.options.map(optionImage).find(Boolean) ??
    roundImage(round)
  );
}

/**
 * A round and the decision it asks are one card (#2153): the decision card, unless only the round holds the media or
 * build to judge. An answer given before the round was posted belongs to an earlier use of the decision's id.
 */
export function askedByCommand(
  review: WorkerReview,
  commands: readonly (Pick<GameCommand, 'decision_id' | 'review_round_id' | 'options'> & { answeredAt?: string })[],
): boolean {
  if (review.kind !== 'round') return false;
  const { id, media, postedAt, buildId, playUrl, sliceUrl } = review.round;
  if (buildId || playUrl || sliceUrl) return false;
  return commands.some(
    (command) =>
      (command.review_round_id === id ||
        (roundAsks(review.round, command.decision_id) &&
          !(command.answeredAt && postedAt && time(command.answeredAt) < time(postedAt)))) &&
      (!isRoundVerdictCommand(command) || Boolean(command.answeredAt)) &&
      (!media.length || command.options.some(optionImage)),
  );
}

/** Keep a legacy round's real media and bind its live verdict command for answer delivery. */
export function linkVerdictRounds(reviews: readonly WorkerReview[], commands: readonly GameCommand[]) {
  const linkedCommands = new Set<GameCommand>();
  const linkedReviews = reviews.flatMap((review): WorkerReview[] => {
    if (review.kind === 'standalone-preview') return [review];
    const linked = commands.filter(
      (command) =>
        isRoundVerdictCommand(command) &&
        command.review_round_id === review.round.id &&
        command.ticket === review.round.ticket,
    );
    if (!linked.length) return [review];
    return linked.map((command) => {
      linkedCommands.add(command);
      return { ...review, taskCommand: { ...command, game_id: review.gameId, game_title: review.gameTitle ?? '' } };
    });
  });
  return { linkedReviews, linkedCommands };
}

export function roundImage(round: Round | undefined): string | undefined {
  const stills = round?.media.filter((item) => item.kind === 'still' && item.role !== 'target') ?? [];
  return stills.map(({ id, url }) => blobUrl(id) ?? reviewImageUrl(url)).find(Boolean);
}
