import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { AiurHttpError, type AiurClient } from '@ogm/aiur-client';
import type { BlobHash, BlobStore } from '@ogm/blob-store';
import type { Db } from '@ogm/db';

import type { QaReviewDaemon } from './daemon.js';
import { isQaGame, QA_DAEMON_TICKET, readQaState, updateQaState } from './state.js';

const DAEMON = 'qa';

async function unsupported(): Promise<never> {
  throw new AiurHttpError(501, 'qa_unsupported', 'the QA aiur boundary does not serve this call', DAEMON);
}

// By default the QA game records verdicts without an agent. During the isolated daemon check, only that check's
// registered decisions and numeric ticket go to the disposable daemon; other QA fixtures keep their recording path.
export function createQaAiurClient(
  db: Db,
  blobStore: () => BlobStore,
  daemon: () => QaReviewDaemon | undefined = () => undefined,
): AiurClient {
  const decision = (id: string) => {
    const found = readQaState(db)?.decisions.find((item) => item.decision_id === id);
    if (!found) throw new AiurHttpError(404, 'not_found', 'decision not found', DAEMON);
    return found;
  };
  const daemonDecision = (id: string) => Object.values(readQaState(db)?.daemonDecisions ?? {}).includes(id);
  const real = () => {
    const instance = daemon();
    if (!instance) throw new AiurHttpError(503, 'qa_daemon_unavailable', 'the QA daemon is unavailable', DAEMON);
    return instance.client;
  };
  return {
    baseUrl: 'qa://aiur',
    startAgentConversation: unsupported,
    configuredModelRoutes: unsupported,
    async capacity() {
      return unsupported();
    },
    async decisions(query, signal) {
      const state = readQaState(db);
      const instance = daemon();
      if (!instance) return state?.decisions ?? [];
      const ids = new Set(Object.values(state?.daemonDecisions ?? {}));
      const decisions = await instance.client.decisions(query, signal);
      return [...(state?.decisions ?? []), ...decisions.filter((item) => ids.has(item.decision_id))];
    },
    async decision(id) {
      if (daemonDecision(id)) return real().decision(id);
      return decision(id);
    },
    async answerAsCreator(id, answer) {
      if (daemonDecision(id)) {
        if (answer.ticket !== QA_DAEMON_TICKET) throw new AiurHttpError(404, 'not_found', 'decision not found', DAEMON);
        return real().answerAsCreator(id, answer);
      }
      const at = new Date().toISOString();
      updateQaState(db, (state) => {
        const found = state.decisions.find((item) => item.decision_id === id);
        if (!found || found.ticket.identifier !== answer.ticket)
          throw new AiurHttpError(404, 'not_found', 'decision not found', DAEMON);
        if (found.version !== answer.expected_version || found.decision_status !== 'open')
          throw new AiurHttpError(409, 'conflict', 'decision already answered', DAEMON);
        found.decision_status = 'answered';
        found.version += 1;
        state.received.push({
          kind: 'answer',
          at,
          ticket: answer.ticket,
          decisionId: id,
          ...(answer.option === undefined ? {} : { option: answer.option }),
          ...(answer.response === undefined ? {} : { response: answer.response }),
        });
      });
    },
    async decisionMedia(id, attachmentId, signal) {
      if (daemonDecision(id)) return real().decisionMedia(id, attachmentId, signal);
      const known = decision(id).options.some((option) =>
        (option.media ?? []).some((item) => item.locator?.attachment_id === attachmentId),
      );
      const file = known ? await blobStore().open(attachmentId as BlobHash) : null;
      if (!file) throw new AiurHttpError(404, 'not_found', 'attachment not found', DAEMON);
      return {
        mime: file.ref.mime,
        body: Readable.toWeb(Readable.from(file.stream)) as ReadableStream<Uint8Array>,
      };
    },
    async ticketDetail(id) {
      const found = readQaState(db)?.tickets?.find((item) => item.identifier === id);
      if (!found) throw new AiurHttpError(404, 'not_found', 'ticket not found', DAEMON);
      return found;
    },
    async ticketDetailMedia(id, url) {
      const item = readQaState(db)
        ?.tickets?.find((ticket) => ticket.identifier === id)
        ?.media.find((media) => media.url === url);
      const file = item ? await blobStore().open(item.id as BlobHash) : null;
      if (!file) throw new AiurHttpError(404, 'not_found', 'media not found', DAEMON);
      return {
        mime: file.ref.mime,
        body: Readable.toWeb(Readable.from(file.stream)) as ReadableStream<Uint8Array>,
      };
    },
    async ticketTranscript(id, cursor) {
      if (id === QA_DAEMON_TICKET) return real().ticketTranscript(id, cursor);
      return { events: [], nextCursor: null };
    },
    async rework(ticket, reason, key) {
      if (ticket === QA_DAEMON_TICKET) return real().rework(ticket, reason, key);
      const at = new Date().toISOString();
      updateQaState(db, (state) => {
        state.received.push({ kind: 'rework', at, ticket, key, reason });
      });
    },
    async message(ticket, text, id, _signal, attachments = []) {
      const at = new Date().toISOString();
      updateQaState(db, (state) => {
        state.received.push({
          kind: 'message',
          at,
          ticket,
          id: id ?? '',
          text,
          attachments: attachments.map((file) => {
            const bytes = Buffer.from(file.data, 'base64');
            return {
              name: file.name,
              mime_type: file.mime_type,
              sha256: createHash('sha256').update(bytes).digest('hex'),
              bytes: bytes.byteLength,
            };
          }),
        });
      });
      return { request_id: id ?? 'qa' };
    },
    async healthz() {
      return true;
    },
    state: unsupported,
    refresh: unsupported,
    async issue(id) {
      if (id === QA_DAEMON_TICKET) return real().issue(id);
      return unsupported();
    },
    usage: unsupported,
    progress: unsupported,
    setSpendCap: unsupported,
    cancel: unsupported,
    pause: unsupported,
    resume: unsupported,
    nudgeTodo: unsupported,
    enqueueTodo: unsupported,
    accounts: unsupported,
    events: unsupported,
    eventsToken: unsupported,
    decide: unsupported,
    executorThread: unsupported,
    executorThreadMessages: unsupported,
    sendExecutorThreadMessage: unsupported,
    uploadExecutorThreadFile: unsupported,
    executorThreadAttachment: unsupported,
  };
}

// The game-to-instance lookup with the QA game routed to its QA boundary; every other game is untouched.
export function withQaAiur(
  db: Db,
  qa: AiurClient,
  real: (gameId: string) => Promise<AiurClient>,
): (gameId: string) => Promise<AiurClient> {
  return async (gameId) => (isQaGame(db, gameId) ? qa : real(gameId));
}
