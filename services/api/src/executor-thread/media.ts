import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import type { StoredMedia } from './ogm-thread.js';

export const BLOB_HEX = /^[0-9a-f]{64}$/u;
export const MEDIA_TYPE = /^(image|audio|video)\/[a-z0-9.+-]{1,60}$/u;

export function mediaKind(
  kind: string | null | undefined,
  mime: string | null | undefined,
): StoredMedia['kind'] | null {
  const family = (mime ?? '').split('/')[0];
  if (kind === 'image' || kind === 'screenshot' || family === 'image') return 'image';
  if (kind === 'audio' || family === 'audio') return 'audio';
  if (kind === 'video' || family === 'video') return 'video';
  return null;
}

/** A send's uploads while aiur is off: blobs this API stored, of a media type. */
export async function storedMedia(
  deps: AppDeps,
  attachments: readonly { upload_id: string; kind: string }[],
): Promise<StoredMedia[]> {
  return Promise.all(
    attachments.map(async (item) => {
      const ref = BLOB_HEX.test(item.upload_id) ? await deps.blobStore.head(`sha256:${item.upload_id}`) : null;
      const kind = mediaKind(item.kind, ref?.mime);
      if (!ref || !kind || !MEDIA_TYPE.test(ref.mime)) throw new HttpError(400, 'invalid_attachment');
      return { hash: ref.hash, kind, mime: ref.mime };
    }),
  );
}
