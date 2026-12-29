import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { LockEntry } from '@ogm/contracts';
import { z } from 'zod';

import { standInAdvice } from '../../../library-app/store.js';
import { resolveEntry, type Locations } from '../../../resolve.js';
import type { Refusal } from '../../../rules.js';

const MANIFEST = 'assets/manifest.json';
const marksSchema = z.object({ assets: z.record(z.string(), z.object({ standIn: z.unknown().optional() })) });

const standInRefusal = (id: string, path: string): Refusal => ({
  code: 'rights',
  rule: 'stand-in',
  id,
  path,
  detail: standInAdvice(id),
});

/** What is wrong with the files of a lock entry on this machine. A stand-in is, only for a game that is published. */
export async function fileRefusals(entry: LockEntry, where: Locations, publish: boolean): Promise<Refusal[]> {
  const { cwd, assetsRoot, blobRoot, collections, downloads } = where;
  const resolution = await resolveEntry(entry, { cwd, assetsRoot, blobRoot, collections, downloads });
  const { id, path } = entry;
  if (resolution.ok) return publish && resolution.standIn ? [standInRefusal(id, path)] : [];
  const detail = `${resolution.detail}. Try: ${resolution.fix}`;
  return [{ code: 'rights', rule: resolution.rule, id, path, detail }];
}

/** The assets that a finished build shows a stand-in for (#4694): its manifest marks each one. */
export async function builtStandIns(cwd: string): Promise<Refusal[]> {
  let text: string;
  try {
    text = await readFile(join(cwd, MANIFEST), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return [];
  }
  /* An imported game may have a file of its own by this name, which holds no stand-ins of ours. */
  const marks = marksSchema.safeParse(input);
  if (!marks.success) return [];
  return Object.entries(marks.data.assets).flatMap(([id, { standIn }]) =>
    standIn ? [standInRefusal(id, MANIFEST)] : [],
  );
}
