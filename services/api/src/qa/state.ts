import { eq } from 'drizzle-orm';
import type { Decision, TicketDetail } from '@ogm/aiur-client';
import { schema, type Db } from '@ogm/db';

// The QA creator account (#859): one dedicated user owning one private game. Its ids, the
// Commands a review E2E seeded and what reached its aiur boundary live in one `app_meta` row, so the boundary needs no
// table of its own and a restart keeps them.
export const QA_STATE_KEY = 'qa:review';

// The recording-mode ticket; the optional real-daemon check uses a separate numeric memory-tracker ticket.
export const QA_TICKET = 'qa-review';

// Used only in the disposable memory tracker. It must never be resolved against a game's real tracker.
export const QA_DAEMON_TICKET = '86102';
export const isQaReviewTicket = (ticket: string) => ticket === QA_TICKET || ticket === QA_DAEMON_TICKET;
export const qaTicketChatKey = (gameId: string, ticket: string) => `ticket:${gameId}:qa:${ticket}`;

// What reached the QA game's aiur boundary: a Command answer, a round's rework or a ticket message, as the real client
// gets it.
export type QaReceived =
  | { kind: 'answer'; at: string; ticket: string; decisionId: string; option?: string; response?: string }
  | { kind: 'rework'; at: string; ticket: string; key: string; reason: string }
  // A ticket chat message (#1417), each attached file by its digest so a check can match the bytes it sent.
  | {
      kind: 'message';
      at: string;
      ticket: string;
      id: string;
      text: string;
      attachments: { name: string; mime_type: string; sha256: string; bytes: number }[];
    };

export type QaState = {
  userId: string;
  email: string;
  gameId: string;
  decisions: Decision[];
  daemonDecisions?: Record<string, string>;
  received: QaReceived[];
  // Ticket details a ticket-detail E2E seeded (#873): open ones list as the game's builds, closed ones as completed.
  tickets?: TicketDetail[];
  voiceDraftId?: string;
  voiceDraftRun?: string;
};

export function readQaState(db: Db): QaState | null {
  const row = db
    .select({ value: schema.appMeta.value })
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, QA_STATE_KEY))
    .get();
  return row ? (JSON.parse(row.value) as QaState) : null;
}

export function writeQaState(db: Db, state: QaState): void {
  const value = JSON.stringify(state);
  db.insert(schema.appMeta)
    .values({ key: QA_STATE_KEY, value })
    .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
    .run();
}

export function updateQaState(db: Db, change: (state: QaState) => void): QaState {
  return db.transaction((tx) => {
    const state = readQaState(tx);
    if (!state) throw new Error('qa_account_missing');
    change(state);
    writeQaState(tx, state);
    return state;
  });
}

export function isQaGame(db: Db, gameId: string): boolean {
  return readQaState(db)?.gameId === gameId;
}
