import { z } from 'zod';

import { UsageError } from '../command.js';

const text = z.string().trim().min(1).max(500);
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const repository = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_][A-Za-z0-9._-]*$/);
const relativePath = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => {
    const parts = value.split('/');
    return (
      !value.includes('\\') &&
      !Array.from(value).some((character) => {
        const code = character.codePointAt(0)!;
        return code < 32 || code === 127;
      }) &&
      !/^[A-Za-z]:/.test(value) &&
      parts.every((part) => part !== '' && part !== '.' && part !== '..' && part !== '.git')
    );
  }, 'must be a safe relative path');
const evidence = z.strictObject({ path: relativePath, sha256 });
const step = z.strictObject({ command: text, args: z.array(z.string().max(4000)).max(100) });

export const recipeSchema = z.strictObject({
  version: z.literal(1),
  upstream: z.strictObject({ repository, revision }),
  engine: z.strictObject({ name: text, version: text, toolchain: text }),
  adapter: z.strictObject({ name: text, version: text, revision, evidence }),
  licenses: z
    .array(evidence.extend({ description: text }))
    .min(1)
    .max(50),
  capabilities: z
    .array(
      z.strictObject({
        name: text,
        status: z.enum(['verified', 'unsupported', 'unknown']),
        evidence: text,
      }),
    )
    .min(1)
    .max(50),
  build: z.strictObject({
    install: z.array(step).min(1).max(20),
    build: z.array(step).min(1).max(20),
    artifact: relativePath,
  }),
});

export type ImportRecipe = z.infer<typeof recipeSchema>;

export function parseRecipe(value: unknown): ImportRecipe {
  const result = recipeSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new UsageError(
      `invalid import recipe at ${issue?.path.join('.') || 'root'}: ${issue?.message}`,
      'review the import recipe',
    );
  }
  return result.data;
}
