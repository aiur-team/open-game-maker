import type { BlobHash } from '@ogm/blob-store';

import type { AppDeps } from '../app/types.js';
import { reviewMediaUrl } from '../blobs/review-url.js';
import { messageAttachments } from '../build-chat/attachments.js';
import { listSince } from '../build-chat/store.js';

// A ticket conversation's messages oldest first; each keeps its time, so the chat can place decisions among them.
export function orderConversation<T extends { at?: string }>(messages: T[]): T[] {
  return messages.sort((a, b) => (Date.parse(a.at ?? '') || 0) - (Date.parse(b.at ?? '') || 0));
}

// The creator's own messages on a ticket, with content IDs for its images.
export async function sentMessages(deps: AppDeps, key: string, gameId: string, origin: string) {
  const sign = (hash: BlobHash) => reviewMediaUrl(deps, `game:${gameId}`, hash, origin);
  return Promise.all(
    listSince(deps.sqlite, key, 0, 10000).map(async (row) => {
      const images = await Promise.all(
        messageAttachments(deps.sqlite, row.id).map(async (file) => {
          const url = await sign(file.blobHash);
          return { name: file.name, id: file.blobHash, url };
        }),
      );
      return {
        text: row.text ?? '',
        at: row.at,
        ...(images.length ? { images } : {}),
        ...(row.mirrorState === 'pending' ? { pending: true, id: row.id } : {}),
      };
    }),
  );
}
