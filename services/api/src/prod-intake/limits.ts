import type { Context } from 'hono';
import type { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { readBoundedBody } from '../app/read-body.js';
import type { ApiBindings } from '../app/types.js';
import { parseValue } from '../app/validate.js';

// Size and rate limits for the production intake (#3738). Each is well above what the app sends.
/** The app sends at most some 65 play events at once, about 30 KB. */
export const MAX_PLAY_BYTES = 128 * 1024;
/** The app sends one load time at a time. */
export const MAX_ACTIVITY_BYTES = 64 * 1024;
/** `sessionId`, `scope` and `marker`: a UUID, and labels the app cuts off at 64 characters. */
export const MAX_PLAY_TEXT = 128;
/** The app sends one session a request. */
export const MAX_PLAY_SESSIONS = 4;
/** Per account and game. A running game sends four batches a minute, and one more at each restart. */
export const PLAY_BATCHES_PER_MINUTE = 30;
export const LOAD_TIMES_PER_MINUTE = 60;
/** What may wait for the studio, which fetches every five minutes. */
export const INTAKE_BYTES_PER_ACCOUNT = 20 * 1024 * 1024;
export const INTAKE_BYTES_TOTAL = 200 * 1024 * 1024;
/** What a waiting request takes besides its events. */
export const INTAKE_ROW_BYTES = 200;

/** The request's JSON, refused with a 413 past `maxBytes` when this is prod. */
export async function intakeBody<S extends z.ZodType>(
  c: Context<ApiBindings>,
  schema: S,
  maxBytes: number,
): Promise<z.output<S>> {
  const limit = c.get('deps').config.production ? maxBytes : Number.MAX_SAFE_INTEGER;
  const bytes = await readBoundedBody(c.req.raw, limit, 'payload_too_large');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
  return parseValue(schema, raw);
}
