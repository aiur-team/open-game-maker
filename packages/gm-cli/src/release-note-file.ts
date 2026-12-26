import { ChangeNoteSchema } from '@ogm/contracts';
import { z } from 'zod';

const TEXT_LIMIT = 240;

export const ReleaseNoteFileSchema = z
  .object({
    impact: z.enum(['major', 'minor', 'patch']),
    kind: z.enum(['fix', 'add', 'change', 'remove']).optional(),
    url: ChangeNoteSchema.shape.url,
    covers: z
      .array(z.string().regex(/^(?:pr:[1-9][0-9]*|commit:[a-f0-9]{40})$/u))
      .max(100)
      .optional(),
    text: z.string().trim().min(1).max(TEXT_LIMIT),
  })
  .strict();

/** A ticket's note, `release-notes/<ticket>.json`, or one of several, `<ticket>-<n>.json`. The guard and publish share this. */
export function isTicketNoteName(name: string, ticket?: string): boolean {
  const match = /^([1-9][0-9]*)(?:-[1-9][0-9]*)?\.json$/u.exec(name);
  return match !== null && (ticket === undefined || match[1] === ticket);
}

/** Parse a note file, or say why it is refused. The guard and publish both report this reason. */
export function readReleaseNoteFile(
  content: string,
): { note: z.infer<typeof ReleaseNoteFileSchema> } | { problem: string } {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return { problem: 'the file is not valid JSON' };
  }
  const parsed = ReleaseNoteFileSchema.safeParse(value);
  if (parsed.success) return { note: parsed.data };
  const problems = parsed.error.issues.map(({ code, path, message }) => {
    const text = (value as { text?: unknown } | null)?.text;
    if (code === 'too_big' && path[0] === 'text' && typeof text === 'string')
      return `text is ${text.trim().length} characters, the limit is ${TEXT_LIMIT}`;
    return path.length ? `${path.join('.')}: ${message}` : message;
  });
  return { problem: problems.join('; ') };
}
