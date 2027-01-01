import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { z } from 'zod';

import { CommandError, UsageError, type GmContext } from '../command.js';
import { errorOf, type Answer } from './client.js';
import { plain } from './sign-in.js';

export function readInput<T>(ctx: GmContext, file: string, schema: z.ZodType<T>, what: string, help: string): T {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolve(ctx.cwd, file), 'utf8'));
  } catch (error) {
    throw new UsageError(`cannot read ${what} ${file}: ${(error as Error).message}`, help);
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const { path, message } = parsed.error.issues[0]!;
  throw new UsageError(
    `${what} ${file}: ${path.join('.') || 'the file'}: ${message}`,
    'correct it, then run this again',
  );
}

/** The app's answer, or its refusal as one sentence. The app alone decides; this only passes its reason on. */
export function accepted(step: string, answer: Answer): Record<string, unknown> {
  if (answer.status < 300) return answer.body as Record<string, unknown>;
  const { message, resetsAt, window } = (answer.body ?? {}) as Record<string, string | undefined>;
  const code = errorOf(answer) ?? `status ${answer.status}`;
  const reason = [
    code,
    ...(message ? [message] : []),
    ...(window ? [`the limit of this ${window} is reached`] : []),
    ...(resetsAt ? [`it resets at ${resetsAt}`] : []),
  ].join('; ');
  throw new CommandError(`the app refused ${step}: ${plain(reason)}`);
}
