import { readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ChangeNoteSchema, type ChangeNote } from '@ogm/contracts';
import type { schema } from '@ogm/db';
import { z } from 'zod';
import { PUBLISH_ACTOR } from '../app/internal-auth.js';
import type { AppDeps } from '../app/types.js';
import { recordFileGrants } from '../games/file-grants.js';
import { PublishFailure } from './publish-failure.js';

export type BuildReleaseNotes = {
  baseReleaseId: string | null;
  baseSha: string | null;
  entries: ChangeNote[];
  /** Whether `gm publish` built this with host file grants (#3660). Only the host's publisher may say so. */
  hostFileGrants?: boolean | undefined;
};
export const BuildReleaseNotesSchema = z
  .object({
    baseReleaseId: z.string().min(1).max(200).nullable(),
    baseSha: z
      .string()
      .regex(/^[a-f0-9]{40}$/u)
      .nullable(),
    entries: ChangeNoteSchema.strict().array().max(500),
    hostFileGrants: z.boolean().optional(),
  })
  .strict();

/** Move metadata atomically out of the servable build and keep it for a restarted staging attempt. */
export async function takeReleaseNotes(directory: string, staging: string): Promise<BuildReleaseNotes | undefined> {
  const artifact = join(directory, '.ogm-release-notes.json');
  const durable = join(staging, 'release-notes.json');
  const staged = await stat(durable).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  const path = staged ? durable : artifact;
  const metadata =
    staged ??
    (await stat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    }));
  if (!metadata) return undefined;
  if (!metadata.isFile() || metadata.size > 512_000) throw new PublishFailure('release_notes_invalid');
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new PublishFailure('release_notes_invalid');
  }
  const result = BuildReleaseNotesSchema.safeParse(value);
  if (!result.success || result.data.entries.some(({ text }) => !text.trim() || text.length > 240))
    throw new PublishFailure('release_notes_invalid');
  if (staged) await rm(artifact, { force: true });
  else await rename(artifact, durable);
  return result.data;
}

export async function readStagedRelease(
  deps: AppDeps,
  job: Pick<typeof schema.jobs.$inferSelect, 'gameId' | 'creatorId'>,
  staged: string,
) {
  const files = join(staged, 'build');
  const releaseNotes = await takeReleaseNotes(files, staged);
  if (releaseNotes?.hostFileGrants !== undefined && job.creatorId !== PUBLISH_ACTOR)
    throw new PublishFailure('release_notes_invalid');
  if (releaseNotes?.hostFileGrants) recordFileGrants(deps.db, job.gameId);
  return { staged, files, releaseNotes };
}

/** A freshly created starter or fork has no prior release history to classify. */
export function initialReleaseFields(gitSha: string) {
  return {
    gitSha,
    releaseNotesJson: JSON.stringify({
      baseReleaseId: null,
      baseSha: null,
      entries: [{ kind: 'add', impact: 'major', text: 'Initial game release' }],
    }),
  };
}
