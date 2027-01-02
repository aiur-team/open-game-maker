import type {
  ChangedThings,
  ChangedValue,
  ChatAttachment,
  JobPlan,
  OfferedShow,
  OfferedStep,
  OfferedThingStep,
} from '@ogm/contracts';

/** An image in the thread: the server's blob URL, or the local preview until the message is stored. */
export type ShownAttachment = ChatAttachment & { url: string };

export type GameConversationTurn = {
  seq: number;
  id: string;
  requestId: string;
  message: string;
  sentAt: string;
  reply: string | null;
  repliedAt: string | null;
  proposal: { kind: 'feature' | 'repair'; complexity: number; plan: JobPlan } | null;
  jobId: string | null;
  ticket?: { state: string; number: number | null; url: string | null } | null;
  admissionError: string | null;
  /** When a request refused for minerals can start. An older server leaves it out. */
  admissionResetsAt?: string | null;
  /** The chat-started job this message asked to stop. */
  stopJobId: string | null;
  attachments: ShownAttachment[];
  /** The settings the answer changes; `[]` when it named none that exist. */
  change?: (OfferedStep | OfferedThingStep)[] | null;
  /** What became of them, once a page has made the change. */
  changed?: (ChangedValue | ChangedThings)[] | null;
  /** What the answer points at in the editor, as buttons under it (#4461). */
  show?: OfferedShow[] | null;
  /** This page is making the change now. */
  changing?: boolean;
  delivery?: 'sending' | 'failed';
  /** Why the failed row waits, when a limit refused it. */
  limit?: string;
  starting?: boolean;
  uploading?: boolean;
};

// An unsent echo sorts last until the server returns the stored turn.
export const OPTIMISTIC_SEQ = Number.MAX_SAFE_INTEGER;

export function mergeTurns(
  current: GameConversationTurn[],
  incoming: GameConversationTurn[],
  sending: ReadonlyMap<string, unknown>,
  answering?: ReadonlySet<string>,
): GameConversationTurn[] {
  const byRequest = new Map(current.map((turn) => [turn.requestId, turn]));
  for (const turn of incoming) {
    const previous = byRequest.get(turn.requestId);
    // A history read can be in flight when a send finishes with the work it started.
    if (previous?.jobId && !turn.jobId) continue;
    if (previous?.admissionError && !turn.admissionError && !turn.jobId) continue;
    if (previous?.ticket && previous.ticket.state !== 'filing' && (!turn.ticket || turn.ticket.state === 'filing'))
      continue;
    if (previous?.reply && !turn.reply) continue;
    // A history read can also be older than what this page just changed.
    const changed = turn.changed ?? previous?.changed;
    byRequest.set(turn.requestId, withDelivery(changed ? { ...turn, changed } : turn, sending, answering));
  }
  return [...byRequest.values()].sort((left, right) => left.seq - right.seq);
}

export function awaitingWork(turn: GameConversationTurn): boolean {
  return Boolean(
    turn.reply &&
    turn.proposal &&
    !turn.jobId &&
    !turn.admissionError &&
    (!turn.ticket || turn.ticket.state === 'filing'),
  );
}

export function withDelivery(
  turn: GameConversationTurn,
  sending: ReadonlyMap<string, unknown>,
  answering?: ReadonlySet<string>,
): GameConversationTurn {
  const active = sending.has(turn.requestId) || answering?.has(turn.id);
  const delivery = turn.reply ? undefined : active ? 'sending' : 'failed';
  const starting = awaitingWork(turn) && active ? true : undefined;
  const changing = Boolean(turn.change?.length && !turn.changed && sending.has(turn.requestId)) || undefined;
  return turn.delivery === delivery && turn.starting === starting && turn.changing === changing
    ? turn
    : { ...turn, delivery, starting, changing };
}

export function optimisticTurn(
  requestId: string,
  message: string,
  attachments: ShownAttachment[],
): GameConversationTurn {
  return {
    seq: OPTIMISTIC_SEQ,
    id: requestId,
    requestId,
    message,
    sentAt: new Date().toISOString(),
    reply: null,
    repliedAt: null,
    proposal: null,
    jobId: null,
    admissionError: null,
    stopJobId: null,
    attachments,
    delivery: 'sending',
  };
}
