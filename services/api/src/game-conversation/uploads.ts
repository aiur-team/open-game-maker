import { randomUUID } from 'node:crypto';

import type { BlobHash, BlobStore } from '@ogm/blob-store';
import { MAX_IMAGE_ATTACHMENT_BYTES, type ChatAttachment } from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, asc, eq, isNull, or } from 'drizzle-orm';

import { HttpError } from '../app/errors.js';
import { MediaError, putCreatorImage } from '../build-chat/media.js';
import type { Thread } from './store.js';

const uploads = schema.gameConversationUploads;
export type Upload = typeof uploads.$inferSelect;

const inThread = (thread: Thread) =>
  and(eq(uploads.gameId, thread.gameId), eq(uploads.userId, thread.userId), eq(uploads.scope, thread.scope));

/** Re-encodes the image (no source metadata survives) and keeps it unbound until a message claims it. */
export async function storeUpload(
  db: Db,
  blobStore: BlobStore,
  thread: Thread,
  input: { name: string; bytes: Uint8Array },
): Promise<Upload> {
  const image = await putCreatorImage(blobStore, input.bytes).catch((error: unknown) => {
    if (error instanceof MediaError) throw new HttpError(422, 'invalid_image');
    throw error;
  });
  const bytes = (await blobStore.head(image.hash))?.bytes ?? input.bytes.byteLength;
  // Re-encoding can grow a near-cap source.
  if (bytes > MAX_IMAGE_ATTACHMENT_BYTES) throw new HttpError(413, 'attachment_too_large');
  const row: Upload = {
    id: `a_${randomUUID()}`,
    ...thread,
    turnId: null,
    name: input.name,
    mime: 'image/webp',
    blobHash: image.hash,
    bytes,
    createdAt: new Date().toISOString(),
  };
  db.insert(uploads).values(row).run();
  return row;
}

/**
 * Binds the uploads to the turn. Each must be this thread's, unbound or already this turn's (a retry); a retry that
 * names other images than the turn already has is a different request.
 */
export function claimUploads(db: Db, thread: Thread, turnId: string, ids: readonly string[]): void {
  for (const id of ids) {
    const claimed = db
      .update(uploads)
      .set({ turnId })
      .where(and(inThread(thread), eq(uploads.id, id), or(isNull(uploads.turnId), eq(uploads.turnId, turnId))))
      .run().changes;
    if (claimed !== 1) throw new HttpError(422, 'attachment_not_found');
  }
  const bound = turnUploads(db, turnId).map((upload) => upload.id);
  if (bound.length !== ids.length || bound.some((id) => !ids.includes(id)))
    throw new HttpError(409, 'conversation_request_conflict');
}

export function turnUploads(db: Db, turnId: string): Upload[] {
  return db
    .select()
    .from(uploads)
    .where(eq(uploads.turnId, turnId))
    .orderBy(asc(uploads.createdAt), asc(uploads.id))
    .all();
}

export const toAttachment = (upload: Upload): ChatAttachment => ({
  id: upload.id,
  kind: 'image',
  name: upload.name,
  mime: upload.mime as ChatAttachment['mime'],
  bytes: upload.bytes,
});

export async function uploadBytes(blobStore: BlobStore, upload: Upload): Promise<Uint8Array | null> {
  const opened = await blobStore.open(upload.blobHash as BlobHash);
  if (!opened) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of opened.stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}
