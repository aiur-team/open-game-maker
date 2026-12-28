import type { EditorContext } from '@ogm/contracts/browser';

import { UNSAVED_EDITS } from '../../lib/unsaved-edits';

/**
 * A message the server has not confirmed: enough to show it again with its Retry. The ids of what was attached are lines
 * of the message itself, so they are kept with it; `context` is what the editor had open then.
 */
export type KeptMessage = { requestId: string; message: string; sentAt: string; context?: EditorContext };

/**
 * Keeps unconfirmed messages of one conversation on this device, for this account only, so that a reload does not lose
 * them. They leave with the account at sign-out, like editor changes that wait (#3911). Nothing here sends anything.
 * One entry a message, so two tabs never write over each other.
 */
export function keptMessages(viewerId: string, conversation: string) {
  const prefix = `${UNSAVED_EDITS}${viewerId}/message/${conversation}/`;
  // Written by this page. One that is gone since was confirmed elsewhere or left at sign-out; it is not written again.
  const written = new Set<string>();

  function read(): KeptMessage[] {
    try {
      return Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix))
        .map((key) => JSON.parse(localStorage.getItem(key)!) as KeptMessage)
        .sort((one, other) => one.sentAt.localeCompare(other.sentAt))
        .map((kept) => (written.add(kept.requestId), kept));
    } catch {
      return [];
    }
  }

  function keep(unconfirmed: readonly KeptMessage[]): void {
    try {
      const waiting = new Set(unconfirmed.map(({ requestId }) => requestId));
      for (const id of written) if (!waiting.has(id)) localStorage.removeItem(prefix + id);
      for (const { requestId, message, sentAt, context } of unconfirmed) {
        if (written.has(requestId)) continue;
        localStorage.setItem(prefix + requestId, JSON.stringify({ requestId, message, sentAt, context }));
        written.add(requestId);
      }
    } catch {
      // A browser that refuses storage keeps nothing.
    }
  }

  return { read, keep };
}
