import type { ComposerAttachment } from '@aiur/conversation';
import type { ChatAttachment } from '@ogm/contracts/browser';
import { ApiError } from '../../lib/api/client';
import { attachmentType, type UploadAttachment } from './attachments';
import type { StreamedChatMessage } from './stream';
import type { ChatConfirmation } from './useChatConfirmation';

/**
 * Posts the composer's draft, and again once the creator confirms a missing sign-in. Nothing is on its way while the
 * step waits, so the composer is not busy then: a task that finishes meanwhile still carries the draft over.
 */
export function postConfirmed(
  element: HTMLElement,
  confirmation: ChatConfirmation | undefined,
  post: () => unknown,
): Promise<void> {
  const idle = () => element.removeAttribute('aria-busy');
  const attempt = async () => {
    element.setAttribute('aria-busy', 'true');
    await post();
  };
  return (confirmation ? confirmation.withConfirmation(attempt, idle) : attempt()).finally(idle);
}

export async function uploadDraftAttachments(
  target: string,
  attachments: ComposerAttachment[],
  uploadAttachment: UploadAttachment,
  uploadedFiles: WeakMap<ComposerAttachment, { target: string; uploaded: ChatAttachment }>,
): Promise<ChatAttachment[]> {
  // Keep the draft locked until every upload settles so a retry can reuse successful uploads.
  const uploads = await Promise.allSettled(
    attachments.map(async (attachment) => {
      const file = attachment.file;
      if (!(file instanceof File)) throw new Error('Invalid attachment');
      const type = attachmentType(file);
      if (!type) throw new Error('Unsupported attachment');
      const cached = uploadedFiles.get(attachment);
      if (cached?.target === target) return cached.uploaded;
      const uploaded = await uploadAttachment(target, file, type);
      uploadedFiles.set(attachment, { target, uploaded });
      return uploaded;
    }),
  );
  return uploads.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}

let optimisticCount = 0;

export function optimisticMessage(jobId: string, text: string, files: File[], spoken = false): StreamedChatMessage {
  const count = (optimisticCount += 1);
  return {
    id: `optimistic-${Date.now()}-${count}`,
    job_id: jobId,
    at: new Date().toISOString(),
    actor: 'creator',
    kind: 'text',
    ...(text ? { text } : {}),
    ...(spoken ? { spoken } : {}),
    ...(files.length === 0
      ? {}
      : {
          attachments: files.map((file, index) => {
            const type = attachmentType(file)!;
            return {
              id: `optimistic-${count}-${index}`,
              kind: type.startsWith('image/') ? ('image' as const) : ('text' as const),
              name: file.name,
              mime: type.startsWith('image/') ? ('image/webp' as const) : (type as 'text/plain'),
              bytes: file.size,
            };
          }),
        }),
    optimistic: true,
  };
}

type PostText = (target: string, text: string, attachmentIds?: string[], spoken?: true) => Promise<unknown>;

/** Shows the message at once, then posts it: the stored message takes its place, a failed one goes away. */
export async function postShown(
  postText: PostText,
  {
    target,
    message,
    opening,
    attachments,
    uploaded,
    uploadedFiles,
    spoken,
    onOptimistic,
    onFailed,
    onPosted,
  }: {
    target: string;
    message: string;
    /** The message is shown already, from before its job was admitted. */
    opening?: StreamedChatMessage;
    attachments: ComposerAttachment[];
    uploaded: ChatAttachment[];
    uploadedFiles: WeakMap<ComposerAttachment, unknown>;
    spoken: boolean;
    onOptimistic?(message: StreamedChatMessage): void;
    onFailed?(messageId: string): void;
    onPosted?(message: StreamedChatMessage): void;
  },
): Promise<void> {
  const files = attachments.map(({ file }) => file as File);
  const optimistic = opening ?? optimisticMessage(target, message, files, spoken);
  if (!opening) onOptimistic?.(optimistic);
  try {
    const ids = uploaded.length ? uploaded.map(({ id }) => id) : undefined;
    const posted = await (spoken ? postText(target, message, ids, true) : postText(target, message, ids));
    if (posted && typeof posted === 'object' && 'id' in posted) {
      onFailed?.(optimistic.id);
      onPosted?.(posted as StreamedChatMessage);
    }
  } catch (error) {
    // A refused attachment id cannot be posted again. Keep the cached uploads for transient failures.
    if (
      error instanceof ApiError &&
      error.status === 422 &&
      (error.body as { error?: unknown } | null)?.error === 'attachment_not_found'
    )
      for (const attachment of attachments) uploadedFiles.delete(attachment);
    onFailed?.(optimistic.id);
    throw error;
  }
}
