import { z } from 'zod';

import { chatSendPath, type ChatTarget } from './qa-chat-surfaces.js';
import { qaNetworkReason } from './qa-deployment.js';
import { CheckUnavailable, requireExecutorThread } from './qa-executor-access.js';

type QaSession = Record<string, string | undefined>;

const Identity = z.object({
  user: z.object({ id: z.string().min(1), email: z.string().min(1) }),
  capability: z.literal('creator'),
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

/** Read-only preflight: the disabled game answerer is unchecked; other HTTP errors still fail the check. */
export async function requireChatAvailable(
  origin: string,
  target: ChatTarget,
  qa: QaSession,
  request: typeof fetch = fetch,
): Promise<void> {
  if (target.surface === 'executor') return requireExecutorThread(origin, qa, request);
  const mainConversation = target.surface === 'editor' || target.surface === 'game';
  const path = chatSendPath(target) + (mainConversation ? '?branch=main' : '');
  const response = await readQaApi(origin, path, qa, request, 'chat history');
  if (mainConversation && response.status === 503) {
    const body = await response.json().catch(() => undefined);
    if (body?.error === 'conversation_unavailable') throw new CheckUnavailable('unchecked: game chat answering is off');
  }
  if (!response.ok) throw new Error(`chat history returned HTTP ${response.status}`);
}
