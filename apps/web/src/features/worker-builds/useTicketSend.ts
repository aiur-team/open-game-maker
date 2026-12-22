import { useRef, useState } from 'react';
import type { ChatAttachment } from '@ogm/contracts/browser';
import { api } from '../../lib/api/client';
import { inlineTextAttachment } from '../build-chat/attachments';
import type { ChatConfirmation } from '../build-chat/useChatConfirmation';

/** Sends the creator's ticket messages to `path`. `begin` pauses the thread's reads and returns how to refresh it. */
export function useTicketSend(
  path: string,
  confirmation: ChatConfirmation,
  begin: () => Promise<() => Promise<unknown>>,
) {
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  // Pasted text never uploads; the composer hands back its id and the words go into the message.
  const pasted = useRef(new Map<string, string>());
  const retry = useRef<{ key: string; id: string }>(undefined);
  async function deliver(message: { text: string; id: string; attachments?: string[] }) {
    const refresh = await begin();
    try {
      await api(path, { method: 'POST', json: message });
    } finally {
      await refresh();
    }
  }
  async function resend(message: { text: string; id: string }) {
    if (sending) return;
    setSending(true);
    setSendError(false);
    try {
      await confirmation.withConfirmation(() => deliver(message));
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  }
  const upload = async (_ticket: string, file: File, type: string): Promise<ChatAttachment> => {
    if (type.startsWith('image/'))
      return api<ChatAttachment>(`${path}/uploads`, {
        method: 'POST',
        headers: { 'content-type': type, 'x-file-name': encodeURIComponent(file.name) },
        body: file,
      });
    const id = crypto.randomUUID();
    pasted.current.set(id, await inlineTextAttachment(file));
    return { id, kind: 'text', name: file.name, mime: 'text/plain', bytes: Math.max(1, file.size) } as ChatAttachment;
  };
  const post = async (_ticket: string, text: string, ids: string[] = []) => {
    const words = [text, ...ids.flatMap((id) => pasted.current.get(id) ?? [])].filter(Boolean).join('\n\n');
    const attachments = ids.filter((id) => !pasted.current.has(id));
    // A retry of the same message keeps its id, so a send whose reply was lost is not delivered twice.
    const key = JSON.stringify([words, attachments]);
    if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
    await deliver({ text: words, id: retry.current.id, ...(attachments.length ? { attachments } : {}) });
    retry.current = undefined;
  };
  return { sending, sendError, resend, upload, post };
}
