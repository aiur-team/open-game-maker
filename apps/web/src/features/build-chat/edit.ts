import type { CreateJobRequest, VoiceTarget } from '@ogm/contracts';

import { api } from '../../lib/api/client';
import { admitJob, type AdmissionResult } from '../scope-chat/admit';
import { decodeReply } from '../worker-builds/ticket-reply';
import type { EditDraft } from './dock';

export const EDIT_JOB_COMPLEXITY = 2;

export const AGENT_EDITS_REQUIRE_MAIN = 'Agent edits are only available on the main version.';

export function editAdmissionKey(draft?: EditDraft, target?: VoiceTarget): string {
  return (
    draft?.idempotencyKey ??
    (target?.kind === 'edit' ? `voice-edit:${target.game_id}:${target.session_id}` : `edit:${crypto.randomUUID()}`)
  );
}

/** The task's own name comes first, so a header cut short on a phone still says which chat this is (#3662). */
export function buildChatTitle(branchId: string, title: string): string {
  return branchId === 'main' ? [title, 'Main version'].filter(Boolean).join(' · ') : title;
}

/** What the creator wrote, without the message a reply quotes. It names the build and is offered again later. */
export const ownWords = (text: string) => decodeReply(text)?.text ?? text;

export function editJobRequest(
  target: Pick<EditDraft, 'gameId' | 'branchId'>,
  text: string,
  start: 'now' | 'at_reset',
  idempotencyKey: string,
  visibleSummary = text,
): CreateJobRequest {
  const line = ownWords(visibleSummary).replace(/\s+/g, ' ').trim();
  return {
    gameId: target.gameId,
    branchId: target.branchId,
    kind: 'feature',
    complexity: EDIT_JOB_COMPLEXITY,
    plan: {
      title: line.length > 120 ? `${line.slice(0, 119)}…` : line,
      summary: visibleSummary.slice(0, 4000),
      scope: { included: [text], excluded: [] },
      tickets: [{ key: 'edit', skills: [], dependsOn: [], acceptanceCriteria: [text] }],
    },
    start,
    idempotencyKey,
  };
}

/** The chat's own step confirms a missing sign-in, so starting its job never opens the sign-in page. */
export function admitFromChat(request: CreateJobRequest, expectedUserId?: string): Promise<AdmissionResult> {
  return admitJob(request, (path, init) =>
    api(path, {
      ...init,
      reauthenticate: false,
      ...(expectedUserId && { expectedUserId, signal: AbortSignal.timeout(30_000) }),
    }),
  );
}

/**
 * A request refused at zero Minerals is kept for this conversation: the sheet shows it until the reset, and the
 * composer offers it again after (#2255).
 */
export function savedRequestScope(
  edit: { gameId: string; branchId: string } | undefined,
  scopeKey: string | undefined,
  jobId: string | undefined,
): string {
  return edit ? `edit-${edit.gameId}-${edit.branchId}${scopeKey ? `-${scopeKey}` : ''}` : `job-${jobId ?? ''}`;
}
