import { createHash } from 'node:crypto';

import { ScopeChoices } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, inArray, isNull } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { getChatRuntime } from '../build-chat/routes.js';
import {
  getChatRow,
  insertChatRow,
  listRecent,
  listSince,
  markMirror,
  pendingMirrors,
  type ChatRow,
} from '../build-chat/store.js';
import { APOLOGY } from '../game-conversation/headless.js';
import {
  DRAFT_ALLOWANCE_TEXT,
  DRAFT_LIMIT_TEXT,
  DRAFT_TURN_MAX_MICRO_USD,
  releaseUnstartedDraftTurn,
  reserveNextDraftTurn,
  settleDraftTurn,
} from './draft-budget.js';
import type { DraftTurn } from './draft-conversation.js';
import { gameDrafts } from './drafts.js';

// Same deadline as a game chat turn (#3429): the backend fallback and the parse retry fit inside it.
const TURN_TIMEOUT_MS = 60_000;
export { DRAFT_LIMIT_TEXT, DRAFT_TURN_MAX_MICRO_USD } from './draft-budget.js';
const ROW_LIMIT = 200;

// A hyphenated id: shownInChat hides the unhyphenated ids of the old aiur transcript copies.
function replyId(source: string): string {
  const hex = createHash('sha256').update(`draft-reply\0${source}`).digest('hex').slice(0, 32);
  return `m_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const chains = new WeakMap<AppDeps, Map<string, Promise<void>>>();

/** Queues the draft's next assistant turn; turns of one draft run one at a time, in order. */
export function scheduleDraftTurn(deps: AppDeps, draftId: string, openingChargeId?: string): Promise<void> {
  let byDraft = chains.get(deps);
  if (!byDraft) chains.set(deps, (byDraft = new Map()));
  const next = (byDraft.get(draftId) ?? Promise.resolve())
    .then(() => answerDraft(deps, draftId, openingChargeId))
    .catch((error: unknown) => deps.log({ event: 'draft-scope-turn-failed', draftId, error: (error as Error).name }));
  byDraft.set(draftId, next);
  void next.then(() => {
    if (byDraft.get(draftId) === next) byDraft.delete(draftId);
  });
  return next;
}

/**
 * The chat mirror's hand-off for a ticketless draft: the creator's stored row is accepted here and answered by the
 * next queued turn. False for any other row, including a pre-#3435 draft that still has its aiur ticket.
 */
export function acceptDraftMessage(deps: AppDeps, messageId: string): boolean {
  const row = getChatRow(deps.sqlite, messageId);
  if (!deps.draftConversation || row?.mirrorState !== 'pending' || !row.jobId.startsWith('draft:')) return false;
  const draft = gameDrafts.get(deps.db, row.jobId.slice('draft:'.length));
  if (!draft || draft.ticketRepo !== null) return false;
  markMirror(deps.sqlite, row.id, 'sent');
  void scheduleDraftTurn(deps, draft.id);
  return true;
}

const sentByCreator = (row: ChatRow) => row.actor === 'creator' && row.mirrorState === 'sent';

function conversation(rows: ChatRow[]): DraftTurn[] {
  return rows.flatMap((row): DraftTurn[] => {
    // An image or file the model cannot see still counts as the creator's turn, so it is answered, not re-greeted.
    if (sentByCreator(row)) return [{ who: 'creator', text: row.text || '(sent an attachment you cannot see)' }];
    return row.actor === 'agent' && row.kind === 'text' && row.text ? [{ who: 'assistant', text: row.text }] : [];
  });
}

const ANSWERED = ['open', 'agreed'];

async function answerDraft(deps: AppDeps, draftId: string, openingChargeId?: string): Promise<void> {
  const draft = gameDrafts.get(deps.db, draftId);
  const answerer = deps.draftConversation;
  const releaseOpening = () => {
    if (openingChargeId) releaseUnstartedDraftTurn(deps, openingChargeId);
  };
  if (!draft || !ANSWERED.includes(draft.status) || draft.gameId !== null || !answerer) return releaseOpening();
  const jobId = `draft:${draftId}`;
  const rows = listRecent(deps.sqlite, jobId, ROW_LIMIT);
  const lastCreator = rows.filter(sentByCreator).at(-1);
  const id = replyId(lastCreator?.id ?? draftId);
  if (getChatRow(deps.sqlite, id)) return releaseOpening();
  const say = (text: string) => {
    const { inserted } = insertChatRow(deps.sqlite, { id, jobId, actor: 'agent', kind: 'text', text });
    if (inserted) getChatRuntime(deps).hub.publish(jobId);
  };
  const admission = openingChargeId
    ? { kind: 'reserved' as const, id: openingChargeId }
    : reserveNextDraftTurn(deps, draftId);
  if (admission.kind === 'closed') return;
  if (admission.kind === 'draft_limit') return say(DRAFT_LIMIT_TEXT);
  if (admission.kind === 'allowance') return say(DRAFT_ALLOWANCE_TEXT);
  let measured = 0;
  let reported = false;
  let unknown = false;
  let reply;
  try {
    reply = await answerer.answer({
      choices: ScopeChoices.parse(JSON.parse(draft.choices)),
      // The message being answered goes last, even when an earlier reply landed after it.
      turns: conversation([...rows.filter((row) => row !== lastCreator), ...(lastCreator ? [lastCreator] : [])]),
      agreed: draft.status === 'agreed',
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
      charge: (microUsd, costUnknown) => {
        if (costUnknown || !Number.isSafeInteger(Math.round(microUsd)) || microUsd < 0) {
          unknown = true;
          return;
        }
        reported = true;
        measured += microUsd;
      },
    });
  } catch (error) {
    deps.log({ event: 'draft-scope-turn-failed', draftId, error: (error as Error).name });
    reply = { reply: APOLOGY };
  } finally {
    const measuredCost = Math.round(measured);
    const cost = reported && !unknown ? measuredCost : Math.max(measuredCost, DRAFT_TURN_MAX_MICRO_USD);
    settleDraftTurn(deps, admission.id, cost);
    deps.log({ event: 'draft-scope-turn-charged', draftId, microUsd: cost });
  }
  // The creator may have left, or finished, while the model answered.
  const latest = gameDrafts.get(deps.db, draftId);
  if (!latest || !ANSWERED.includes(latest.status) || latest.gameId !== null) return;
  // Only the creator's own newest word agrees a plan: never the opening turn, and never a reply that a message sent
  // during the model call has already overtaken (that message gets its own turn next).
  const newest = listSince(deps.sqlite, jobId, lastCreator?.seq ?? 0, ROW_LIMIT).some(sentByCreator);
  if (reply.scope && latest.status === 'open' && lastCreator && !newest) {
    // agree keeps its own checks: this draft's session, the next revision, and a draft that is still open.
    gameDrafts.agree(deps.db, draftId, { ...reply.scope, session_id: draftId, revision: latest.revision + 1 });
  }
  say(reply.reply);
}

/**
 * Turns live in this process, so a restart drops any that were queued or running. Once at startup, accept creator
 * rows a crash left pending and queue every unanswered ticketless draft; the reply ids make a repeat a no-op.
 */
export function resumeDraftTurns(deps: AppDeps): void {
  if (!deps.draftConversation) return;
  const drafts = deps.db
    .select({ id: schema.gameDrafts.id })
    .from(schema.gameDrafts)
    .where(
      and(
        inArray(schema.gameDrafts.status, ['open', 'agreed']),
        isNull(schema.gameDrafts.ticketRepo),
        isNull(schema.gameDrafts.gameId),
      ),
    )
    .all();
  for (const { id } of drafts) {
    for (const row of pendingMirrors(deps.sqlite, `draft:${id}`)) markMirror(deps.sqlite, row.id, 'sent');
    void scheduleDraftTurn(deps, id);
  }
}
