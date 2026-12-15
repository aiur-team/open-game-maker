import type { Context } from 'hono';
import type { z } from 'zod';

import { HttpError } from './errors.js';

export function parseValue<S extends z.ZodType>(schema: S, raw: unknown, status: 400 | 422 = 400): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map(({ code, path, message }) => ({ code, path, message }));
    throw new HttpError(status, 'invalid_request', undefined, issues);
  }
  return result.data;
}

export async function parseBody<S extends z.ZodType>(
  c: Context,
  schema: S,
  status: 400 | 422 = 400,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(status, 'invalid_json');
  }
  return parseValue(schema, raw, status);
}

export function parseQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
  return parseValue(schema, c.req.query());
}
