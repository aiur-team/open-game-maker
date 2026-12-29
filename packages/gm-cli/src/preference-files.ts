import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { CommandError } from './command.js';
import type { Preference } from './preferences.js';

const nonempty = z.string().trim().min(1);
const preferenceSchema = z
  .object({
    id: nonempty,
    date: z.iso.date(),
    quote: z.string().refine((quote) => quote.trim().length > 0, 'quote must not be empty'),
    source: z.url(),
    scope: z.string().regex(/^(?:all|(?:game|role|area|lane):[a-z0-9]+(?:-[a-z0-9]+)*)$/),
    topic: nonempty,
    value: nonempty,
    owner_ticket: z.number().int().positive(),
    check: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('review-only'), reason: nonempty }).strict(),
      z.object({ kind: z.literal('rule'), id: nonempty }).strict(),
    ]),
    status: z.enum(['active', 'superseded']),
    fixed: z.literal(true).optional(),
    conflicts_with: z.array(nonempty).optional(),
    compatible_with: z.array(nonempty).optional(),
    supersedes: z.array(nonempty).optional(),
    superseded_by: nonempty.optional(),
  })
  .strict();

export function readPreferences(directory: string): Preference[] {
  try {
    return readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => {
        const path = join(directory, name);
        if (!lstatSync(path).isFile()) throw new Error(`${name}: preference must be a regular file`);
        const entry = preferenceSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
        if (`${entry.id}.json` !== name) throw new Error(`${name}: filename must match preference id`);
        return entry;
      });
  } catch (error) {
    throw new CommandError(`cannot read preferences: ${error instanceof Error ? error.message : String(error)}`);
  }
}
