import { z } from 'zod';

import { chatHistoryPath, gameChatScope, type ChatTarget, type TerminalChatTarget } from './qa-chat-surfaces.js';
import { qaNetworkReason } from './qa-deployment.js';
import { CheckUnavailable, requireExecutorThread } from './qa-executor-access.js';

type QaSession = Record<string, string | undefined>;

const Identity = z.object({
  user: z.object({ id: z.string().min(1), email: z.string().min(1) }),
  capability: z.literal('creator'),
});

const TerminalJob = z.object({
  id: z.string().min(1),
  creatorId: z.string().min(1),
  gameId: z.string().min(1),
  branchId: z.string().min(1),
  state: z.enum(['done', 'failed', 'cancelled']),
  plan: z.object({ title: z.string().trim().min(1) }),
});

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

/** The shared preview's fixed QA maker must own the test game and be the signed-in creator. */
export async function requireQaChatIdentity(
  origin: string,
  ownerId: string,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  const email = qa.OGM_QA_EMAIL?.trim().toLowerCase();
  if (!email || !/^qa-health-maker@[^@\s]+$/u.test(email)) throw new Error('the fixed QA maker session is required');
  const response = await readQaApi(origin, '/api/v1/me', qa, request, 'QA session');
  if (!response.ok) throw new Error(`QA session returned HTTP ${response.status}`);
  const identity = Identity.safeParse(await response.json().catch(() => undefined));
  if (!identity.success || identity.data.user.id !== ownerId || identity.data.user.email.toLowerCase() !== email)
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

/** Read-only preflight: the disabled game answerer is unchecked; other HTTP errors still fail the check. */
export async function requireChatAvailable(
  origin: string,
  target: ChatTarget,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  if (target.surface === 'executor') return requireExecutorThread(origin, qa, request);
  const mainConversation = gameChatScope(target) !== undefined;
  const path = chatHistoryPath(target);
  const response = await readQaApi(origin, path, qa, request, 'chat history');
  if (mainConversation && response.status === 503) {
    const body = await response.json().catch(() => undefined);
    if (body?.error === 'conversation_unavailable') throw new CheckUnavailable('unchecked: game chat answering is off');
  }
  if (!response.ok) throw new Error(`chat history returned HTTP ${response.status}`);
}
