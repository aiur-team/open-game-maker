import { createHash } from 'node:crypto';

import type { JobPlan, Reservation } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, inArray } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { qaTicketChatKey, readQaState, updateQaState } from './state.js';
import { gameDrafts, type GameDraft } from '../new-game/drafts.js';

// The voice E2E (#879) uses a ticket on the QA game for dictation and two-way voice. Its job is filed and released,
// so it takes no job slot. Its ticket lives in the `qa` repository, which no real game uses.
export const QA_VOICE_REPO = 'qa';
export const QA_VOICE_ISSUE = 879;
export const QA_VOICE_TITLE = 'QA voice';

export function isQaVoiceFixture(draft: Pick<GameDraft, 'ticketRepo' | 'ticketNumber'>): boolean {
  return draft.ticketRepo === QA_VOICE_REPO && draft.ticketNumber === QA_VOICE_ISSUE;
}

// Chat contracts accept only `j_<uuid>` (#3303). The id is derived from the run so its report and cleanup find it again.
export function qaVoiceJobId(run: string): string {
  const hex = createHash('sha256').update(`qa-voice:${run}`).digest('hex');
  return `j_${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
const jobId = qaVoiceJobId;

function requireQa(db: Db) {
  const state = readQaState(db);
  if (!state) throw new HttpError(409, 'qa_account_missing');
  return state;
}

export function seedVoiceFixture(deps: AppDeps, run: string) {
  const state = requireQa(deps.db);
  deleteVoiceFixtures(deps);
  const at = new Date().toISOString();
  const plan: JobPlan = {
    title: QA_VOICE_TITLE,
    summary: 'The prod voice check: dictation into this chat and one short voice session.',
    scope: { included: ['voice'], excluded: [] },
    tickets: [{ key: 'V1', skills: [], dependsOn: [], acceptanceCriteria: ['voice reaches this chat'] }],
  };
  const reservation: Reservation = { amountMicroUsd: 0, sizeClass: 'small', confidence: 'low' };
  const draft = deps.sqlite
    .transaction(() => {
      deps.db
        .insert(schema.jobs)
        .values({
          id: jobId(run),
          gameId: state.gameId,
          branchId: 'main',
          creatorId: state.userId,
          kind: 'feature',
          complexity: 1,
          state: 'filed',
          start: 'now',
          startAt: null,
          slot: 'edit',
          plan: JSON.stringify(plan),
          reservation: JSON.stringify(reservation),
          hardCapMicroUsd: 0,
          usageMicroUsd: 0,
          aiurRepo: QA_VOICE_REPO,
          aiurIssueNumber: QA_VOICE_ISSUE,
          releasedAt: at,
          createdAt: at,
          updatedAt: at,
        })
        .run();
      const seededDraft = gameDrafts.create(deps.db, {
        creatorId: state.userId,
        choices: {
          genre: 'Open-ended',
          vibe: 'Open-ended',
          family: 'any',
          world: 'Open-ended',
          players: 'single',
          pov: 'fixed',
        },
      });
      gameDrafts.attachTicket(deps.db, seededDraft.id, QA_VOICE_REPO, QA_VOICE_ISSUE);
      updateQaState(deps.db, (qa) => {
        qa.voiceDraftId = seededDraft.id;
        qa.voiceDraftRun = run;
        qa.tickets = [
          ...(qa.tickets ?? []).filter((ticket) => ticket.identifier !== String(QA_VOICE_ISSUE)),
          {
            identifier: String(QA_VOICE_ISSUE),
            title: QA_VOICE_TITLE,
            url: null,
            state: 'open',
            status: 'working',
            phase: 'work',
            summary: { text: 'QA voice check' },
            pr: null,
            live: { running: true, activity: null },
            media: [],
            timeline: [],
          },
        ];
      });
      return seededDraft;
    })
    .immediate();
  return { gameId: state.gameId, jobId: jobId(run), title: QA_VOICE_TITLE, draftId: draft.id };
}

// What reached the run's build chat: the voice host stores each final turn there, the creator's and the agent's.
export function voiceFixtureReport(deps: AppDeps, run: string) {
  requireQa(deps.db);
  const job = deps.db
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId(run)))
    .get();
  if (!job) throw new HttpError(404, 'qa_run_not_found');
  const messages = deps.db
    .select({
      actor: schema.buildChatMessages.actor,
      kind: schema.buildChatMessages.kind,
      text: schema.buildChatMessages.text,
    })
    .from(schema.buildChatMessages)
    .where(eq(schema.buildChatMessages.jobId, job.id))
    .orderBy(asc(schema.buildChatMessages.seq))
    .all();
  const draftId = readQaState(deps.db)?.voiceDraftId;
  const draftMessages = draftId
    ? deps.db
        .select({
          actor: schema.buildChatMessages.actor,
          kind: schema.buildChatMessages.kind,
          text: schema.buildChatMessages.text,
        })
        .from(schema.buildChatMessages)
        .where(eq(schema.buildChatMessages.jobId, `draft:${draftId}`))
        .orderBy(asc(schema.buildChatMessages.seq))
        .all()
    : [];
  return { jobId: job.id, messages, draftId, draftMessages };
}

// Remove a run's voice fixtures, including the ticket conversation and its QA receipts.
export function deleteVoiceFixtures(deps: AppDeps, run?: string) {
  deps.db.transaction(
    (tx) => {
      const state = requireQa(tx);
      const draftId = run === undefined || state.voiceDraftRun === run ? state.voiceDraftId : undefined;
      const ids = tx
        .select({ id: schema.jobs.id })
        .from(schema.jobs)
        .where(
          and(
            eq(schema.jobs.gameId, state.gameId),
            eq(schema.jobs.aiurRepo, QA_VOICE_REPO),
            eq(schema.jobs.aiurIssueNumber, QA_VOICE_ISSUE),
            ...(run === undefined ? [] : [eq(schema.jobs.id, jobId(run))]),
          ),
        )
        .all()
        .map(({ id }) => id);
      if (ids.length > 0) {
        tx.delete(schema.buildChatMessages).where(inArray(schema.buildChatMessages.jobId, ids)).run();
        tx.delete(schema.jobs).where(inArray(schema.jobs.id, ids)).run();
      }
      if (draftId) {
        const draftJobId = `draft:${draftId}`;
        tx.delete(schema.buildChatAttachments).where(eq(schema.buildChatAttachments.jobId, draftJobId)).run();
        tx.delete(schema.buildChatMessages).where(eq(schema.buildChatMessages.jobId, draftJobId)).run();
        tx.delete(schema.gameDrafts).where(eq(schema.gameDrafts.id, draftId)).run();
      }
      // The ticket number is shared across runs. A delayed cleanup must leave its replacement's chat intact.
      const ownsTicket = state.voiceDraftRun === undefined ? ids.length > 0 : state.voiceDraftRun === run;
      const clearTicket = run === undefined || ownsTicket;
      const voiceTicket = String(QA_VOICE_ISSUE);
      if (clearTicket) {
        const key = qaTicketChatKey(state.gameId, voiceTicket);
        tx.delete(schema.buildChatAttachments).where(eq(schema.buildChatAttachments.jobId, key)).run();
        tx.delete(schema.buildChatMessages).where(eq(schema.buildChatMessages.jobId, key)).run();
      }
      if (!draftId && !clearTicket) return;
      updateQaState(tx, (qa) => {
        if (draftId) {
          delete qa.voiceDraftId;
          delete qa.voiceDraftRun;
        }
        if (clearTicket) {
          qa.tickets = (qa.tickets ?? []).filter((ticket) => ticket.identifier !== voiceTicket);
          qa.received = qa.received.filter((receipt) => receipt.kind !== 'message' || receipt.ticket !== voiceTicket);
        }
      });
    },
    { behavior: 'immediate' },
  );
}
