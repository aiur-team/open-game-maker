import { CreatePlaySnapshotSchema } from '@ogm/contracts';
import type { Context } from 'hono';

import { HttpError } from '../app/errors.js';
import { readBoundedBody } from '../app/read-body.js';

/** Bound the save and captured editor design separately. */
const MAX_SNAPSHOT_BYTES = 640 * 1024;
const MAX_DESIGN_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_SNAPSHOT_BYTES + MAX_DESIGN_BYTES;

/** The moment a player asks to keep, held to the same shape and sizes in the studio and on prod. */
export async function readSnapshotRequest(c: Context) {
  if (Number(c.req.header('content-length') ?? '0') > MAX_REQUEST_BYTES) {
    throw new HttpError(413, 'snapshot_too_large');
  }
  const bytes = await readBoundedBody(c.req.raw, MAX_REQUEST_BYTES, 'snapshot_too_large');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
  const body = CreatePlaySnapshotSchema.safeParse(raw);
  if (!body.success) {
    throw new HttpError(
      400,
      'invalid_request',
      undefined,
      body.error.issues.map(({ code, path, message }) => ({ code, path, message })),
    );
  }
  const { editorDesign, playingDesign } = body.data;
  const saveEnvelope = { ...body.data, editorDesign: undefined, playingDesign: undefined, snapshotPermit: undefined };
  if (
    Buffer.byteLength(JSON.stringify(saveEnvelope)) > MAX_SNAPSHOT_BYTES ||
    (editorDesign && Buffer.byteLength(JSON.stringify(editorDesign)) > MAX_DESIGN_BYTES) ||
    (playingDesign && Buffer.byteLength(JSON.stringify(playingDesign)) > MAX_DESIGN_BYTES)
  ) {
    throw new HttpError(413, 'snapshot_too_large');
  }
  return body.data;
}
