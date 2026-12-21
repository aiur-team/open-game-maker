import { randomBytes } from 'node:crypto';
import { link, mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';

import { coveredBy, knownLicense, openQueue, type IntakeMode, type OpenEntry } from './queue.js';
import { runImport, type ImportResult, type ImportRunner } from './run.js';
import { runMapImport, type MapImportRunner } from './maps.js';
import { readStatus, writeStatus, type DoneJob, type JobStatus } from './status.js';

export type { ImportRunner } from './run.js';

type Emit = (name: string, payload: Record<string, unknown>) => void;

type PollOptions = {
  assetsRoot: string;
  stateDir: string;
  gmBin?: string;
  run?: ImportRunner;
  runMaps?: MapImportRunner;
  mode?: IntakeMode;
  emit?: Emit;
  now?: () => Date;
};

const sleep = (milliseconds: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds));

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'drop'
  );
}

async function writeOnce(path: string, value: unknown): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`);
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
    await link(temporary, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

function canonicalIntake(entry: OpenEntry, result: ImportResult, confirmedBy: string | null) {
  return {
    status: result.status,
    collection: result.collection,
    license: result.license,
    rights: result.rights ?? entry.manifest.usage_rights ?? null,
    confirmed_by: confirmedBy,
    ...(entry.maps ? { tagging: 'complete' } : {}),
    date: entry.manifest.downloaded_at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
  };
}

async function writeReceipt(entry: OpenEntry, value: unknown): Promise<boolean> {
  if (entry.maps) await writeOnce(join(dirname(entry.manifestPath), 'intake.json'), value);
  return writeOnce(entry.intakePath, value);
}

function eventName(status: JobStatus): string {
  return `intake.${status}`;
}

async function markDuplicate(entry: OpenEntry, collection: string | null, now: Date): Promise<boolean> {
  return writeReceipt(entry, {
    status: 'duplicate',
    collection,
    license: null,
    rights: entry.manifest.usage_rights ?? null,
    confirmed_by: null,
    date: entry.manifest.downloaded_at?.slice(0, 10) ?? now.toISOString().slice(0, 10),
  });
}

async function importPack(entry: OpenEntry, options: PollOptions): Promise<ImportResult> {
  const license = await knownLicense(entry, options.assetsRoot);
  const prefix = license === 'CC0-1.0' ? 'kenney' : 'drive';
  const id = `${prefix}-${slug(entry.entry.name)}-${slug(entry.entry.drop_id).replaceAll('-', '').slice(0, 8) || 'drop'}`;
  const args = ['packs', 'import', '--from-queue', entry.entry.drop_id, '--id', id, '--json'];
  if (license) args.push('--license', license);
  return (options.run ?? runImport)({
    gmBin: options.gmBin ?? 'gm',
    nice: ['-n', '10'],
    args,
    id,
    dropId: entry.entry.drop_id,
  });
}

function orderedEntries(entries: OpenEntry[]): OpenEntry[] {
  // Revisions contain a cumulative file manifest. Tag the newest first and mark
  // an older revision covered only when all its original files were included.
  return [
    ...entries.filter((entry) => !entry.maps),
    ...entries.filter((entry) => entry.maps).sort((a, b) => (b.manifest.revision ?? 0) - (a.manifest.revision ?? 0)),
  ];
}

export async function pollIntake(options: PollOptions): Promise<{ hadError: boolean }> {
  const emit =
    options.emit ?? ((name, payload) => process.stdout.write(`${JSON.stringify({ event: name, ...payload })}\n`));
  const now = options.now ?? (() => new Date());
  const statusPath = join(
    resolve(options.stateDir),
    'intake',
    options.mode === 'maps' ? 'maps-status.json' : 'status.json',
  );
  const previous = await readStatus(statusPath);
  const { open: entries, problems } = await openQueue(options.assetsRoot, options.mode);
  const done = [...previous.done];
  const counts = { ...previous.counts };
  const seen = new Map(done.map((job) => [job.fingerprint, job]));
  const taggedMaps: Array<{ entry: OpenEntry; collection: string }> = [];
  const failedMaps: OpenEntry[] = [];
  let lastError: string | null = problems.at(-1) ?? null;
  let failures = problems.length;
  for (const problem of problems) emit('intake.error', { error: problem });

  const record = (
    entry: OpenEntry,
    status: JobStatus,
    collection: string | null,
    { thumbnail_error, taxonomy_error }: Pick<ImportResult, 'thumbnail_error' | 'taxonomy_error'> = {},
  ): void => {
    const job: DoneJob = {
      drop_id: entry.entry.drop_id,
      status,
      collection,
      at: now().toISOString(),
      fingerprint: entry.fingerprint,
    };
    done.push(job);
    counts[status] = (counts[status] ?? 0) + 1;
    seen.set(entry.fingerprint, job);
    emit(eventName(status), {
      drop_id: entry.entry.drop_id,
      status,
      collection,
      ...(thumbnail_error ? { thumbnail_error } : {}),
      ...(taxonomy_error ? { taxonomy_error } : {}),
    });
  };

  for (const entry of orderedEntries(entries)) {
    if (!entry.manifest.integrity_ok) {
      const reason = (entry.manifest.problems ?? ['integrity check failed']).join('; ');
      if (!(await writeReceipt(entry, { status: 'blocked', reason }))) continue;
      record(entry, 'blocked', null);
      continue;
    }
    const covered = taggedMaps.find((later) => coveredBy(entry, later.entry));
    const duplicate = covered ?? seen.get(entry.fingerprint);
    if (duplicate && (!entry.maps || duplicate.collection === 't1:vtt-maps@v1')) {
      const wrote = await markDuplicate(entry, duplicate.collection, now());
      if (!wrote) continue;
      record(entry, 'duplicate', duplicate.collection);
      continue;
    }
    if (failedMaps.some((later) => coveredBy(entry, later))) {
      failures += 1;
      continue;
    }
    try {
      if (entry.maps) {
        const result = await (options.runMaps ?? runMapImport)({
          manifestPath: entry.manifestPath,
          assetsRoot: options.assetsRoot,
          gmBin: options.gmBin ?? 'gm',
        });
        if (await writeReceipt(entry, canonicalIntake(entry, result, null)))
          record(entry, result.status, result.collection);
        taggedMaps.push({ entry, collection: result.collection });
        continue;
      }
      const result = await importPack(entry, options);
      await writeOnce(entry.intakePath, canonicalIntake(entry, result, result.confirmed_by ?? null));
      record(entry, result.status, result.collection, result);
    } catch (error) {
      if (entry.maps) failedMaps.push(entry);
      failures += 1;
      const message = error instanceof Error ? error.message : String(error);
      lastError = `${entry.entry.drop_id}: ${message}`;
      emit('intake.error', { drop_id: entry.entry.drop_id, error: message });
    }
  }

  const recent = done.slice(-50);
  await writeStatus(statusPath, {
    updated: now().toISOString(),
    open: failures,
    counts,
    done: recent,
    last_error: lastError,
  });
  // A permanently bad queue line is reported but must not slow every other drop to the error backoff.
  return { hadError: failures > problems.length };
}

export async function main(): Promise<never> {
  const config = loadEnv('intake', {
    OGM_ASSETS_ROOT: { kind: 'path' },
    OGM_STATE_DIR: { kind: 'path' },
  });
  // The CPU tagger can run for hours. Keep ordinary imports polling independently.
  const options = { assetsRoot: config.OGM_ASSETS_ROOT, stateDir: config.OGM_STATE_DIR };
  return Promise.race([pollForever({ ...options, mode: 'packs' }), pollForever({ ...options, mode: 'maps' })]);
}

async function pollForever(options: PollOptions): Promise<never> {
  while (true) {
    let hadError = true;
    try {
      ({ hadError } = await pollIntake(options));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`intake poll failed: ${message}\n`);
    }
    await sleep(hadError ? 5 * 60_000 : 30_000);
  }
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath === fileURLToPath(import.meta.url)) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`intake: ${message}\n`);
    process.exitCode = 1;
  });
}
