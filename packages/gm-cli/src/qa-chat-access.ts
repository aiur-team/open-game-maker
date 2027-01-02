import { z } from 'zod';

import {
  chatHistoryPath,
  gameChatScope,
  type ChatTarget,
  type OpenTaskTarget,
  type TerminalChatTarget,
} from './qa-chat-surfaces.js';
import { qaNetworkReason } from './qa-deployment.js';
import { CheckUnavailable, requireExecutorThread } from './qa-executor-access.js';

type QaSession = Record<string, string | undefined>;

const Identity = z.object({
  user: z.object({ id: z.string().min(1), email: z.string().min(1) }),
  capability: z.literal('creator'),
});

const QaJob = z.object({
  id: z.string().min(1),
  creatorId: z.string().min(1),
  gameId: z.string().min(1),
  branchId: z.string().min(1),
  aiurIssueNumber: z.number().nullish(),
  plan: z.object({ title: z.string().trim().min(1) }),
});
const TerminalJob = QaJob.extend({ state: z.enum(['done', 'failed', 'cancelled']) });

async function readQaApi(
  origin: string,
  path: string,
  qa: QaSession,
  request: typeof fetch,
  subject: string,
): Promise<Response> {
  return request(`${origin}${path}`, {
    headers: { cookie: `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  }).catch((error: unknown) => {
    throw new Error(`could not reach ${subject} (${qaNetworkReason(error)})`, { cause: error });
  });
}

/** The user id of the fixed QA maker; a session of any other account is refused. */
export async function qaMakerId(origin: string, qa: QaSession, request: typeof fetch = fetch): Promise<string> {
  const email = qa.OGM_QA_EMAIL?.trim().toLowerCase();
  if (!email || !/^qa-health-maker@[^@\s]+$/u.test(email)) throw new Error('the fixed QA maker session is required');
  const response = await readQaApi(origin, '/api/v1/me', qa, request, 'QA session');
  if (!response.ok) throw new Error(`QA session returned HTTP ${response.status}`);
  const identity = Identity.safeParse(await response.json().catch(() => undefined));
  if (!identity.success || identity.data.user.email.toLowerCase() !== email)
    throw new Error('the session does not match the QA game owner');
  return identity.data.user.id;
}

/** The shared preview's fixed QA maker must own the test game and be the signed-in creator. */
export async function requireQaChatIdentity(
  origin: string,
  ownerId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  if ((await qaMakerId(origin, qa, request)) !== ownerId)
    throw new Error('the session does not match the QA game owner');
}

/** Verify the finished task belongs to this QA account and game before opening its Activity row. */
export async function resolveTerminalChat(
  origin: string,
  gameId: string,
  jobId: string,
  ownerId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<TerminalChatTarget> {
  const response = await readQaApi(origin, `/api/v1/jobs/${encodeURIComponent(jobId)}`, qa, request, 'QA task');
  if (!response.ok) throw new Error(`QA task returned HTTP ${response.status}`);
  const job = TerminalJob.safeParse(await response.json().catch(() => undefined));
  if (!job.success || job.data.id !== jobId || job.data.gameId !== gameId || job.data.creatorId !== ownerId)
    throw new Error('the task must be a finished job owned by the QA maker on the QA game');
  return {
    surface: 'ticket',
    gameId,
    terminalJob: { id: jobId, branchId: job.data.branchId, title: job.data.plan.title },
  };
}

/** The newest finished task of the QA maker that Activity shows as a card of its own. */
export async function latestTerminalJob(
  origin: string,
  gameId: string,
  ownerId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<string> {
  const path = `/api/v1/jobs?gameId=${encodeURIComponent(gameId)}`;
  const response = await readQaApi(origin, path, qa, request, 'QA tasks');
  if (!response.ok) throw new Error(`QA tasks returned HTTP ${response.status}`);
  const { jobs } = z.object({ jobs: z.array(z.unknown()) }).parse(await response.json());
  const finished = jobs.flatMap((job) => TerminalJob.safeParse(job).data ?? []);
  // Activity lists a task that has an issue under that issue, and one title on two cards cannot be told apart.
  // The API returns the oldest task first.
  const job = finished
    .filter(({ creatorId, aiurIssueNumber }) => creatorId === ownerId && aiurIssueNumber == null)
    .filter(({ plan }) => finished.filter((other) => other.plan.title === plan.title).length === 1)
    .at(-1);
  if (!job) throw new CheckUnavailable('unchecked: the QA game has no finished task to ask about');
  return job.id;
}

/** A task the QA maker asked for, in any of its games, that has not finished: the one named, or the newest. */
export async function resolveOpenTask(
  origin: string,
  jobId: string,
  ownerId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<OpenTaskTarget> {
  const response = await readQaApi(origin, '/api/v1/jobs?state=active', qa, request, 'QA tasks');
  if (!response.ok) throw new Error(`QA tasks returned HTTP ${response.status}`);
  const { jobs } = z.object({ jobs: z.array(QaJob) }).parse(await response.json());
  // The API returns the oldest task first.
  const job = jobs.filter(({ id, creatorId }) => creatorId === ownerId && (jobId === 'latest' || id === jobId)).at(-1);
  if (job) return { surface: 'ticket', gameId: job.gameId, openJob: { id: job.id, title: job.plan.title } };
  if (jobId === 'latest') throw new CheckUnavailable('unchecked: the QA maker has no unfinished task to ask about');
  throw new Error('the task must be an unfinished job of the QA maker');
}

export const UNFINISHED_GAME = '/api/v1/new-game/unfinished';

/** End the New Game an earlier check left unfinished, or this one meets the offer to continue it. */
export async function endQaUnfinishedGame(
  origin: string,
  makerId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  const response = await request(`${origin}${UNFINISHED_GAME}`, {
    method: 'DELETE',
    headers: {
      cookie: `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}`,
      // The API refuses it when the session is another account's.
      'x-ogm-expected-user-id': makerId,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`ending the unfinished New Game returned HTTP ${response.status}`);
}

/** Release the draft that New Game Talk opened for the check. */
export async function closeQaDraft(
  origin: string,
  draftId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  const response = await request(`${origin}/api/v1/game-drafts/${encodeURIComponent(draftId)}/abandon`, {
    method: 'POST',
    headers: { cookie: `${qa.OGM_QA_SESSION_COOKIE_NAME}=${qa.OGM_QA_SESSION_COOKIE}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`closing the New Game draft returned HTTP ${response.status}`);
}

/** Read-only preflight: the disabled game answerer is unchecked; other HTTP errors still fail the check. */
export async function requireChatAvailable(
  origin: string,
  target: ChatTarget,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  if (target.surface === 'executor') return requireExecutorThread(origin, qa, request);
  // Talk has no thread to read before its page opens a draft.
  if (target.surface === 'new-game') return;
  // An unfinished task's thread is a stream; its answers come from the same place as the game's own chat.
  if ('openJob' in target)
    return requireChatAvailable(origin, { surface: 'editor', gameId: target.gameId }, qa, request);
  const mainConversation = gameChatScope(target) !== undefined;
  const path = chatHistoryPath(target);
  const response = await readQaApi(origin, path, qa, request, 'chat history');
  if (mainConversation && response.status === 503) {
    const body = await response.json().catch(() => undefined);
    if (body?.error === 'conversation_unavailable') throw new CheckUnavailable('unchecked: game chat answering is off');
  }
  if (!response.ok) throw new Error(`chat history returned HTTP ${response.status}`);
}
