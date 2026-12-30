import type { ComposerAttachment } from '@aiur/conversation';
import type { ChatAttachment } from '@ogm/contracts/browser';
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
