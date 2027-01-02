import { randomUUID } from 'node:crypto';

import { UPLOAD_DAYS } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';

type Deps = Pick<AppDeps, 'sqlite'>;
type BuildRow = typeof schema.builds.$inferSelect;

/**
 * A finished build that somebody uploaded (#4698), kept in `app_meta` under its build. The build itself stays
 * `building` until it is released: no list, player, grant or release takes such a build, so everything that does not
 * know about uploads leaves it alone.
 */
export type UploadRecord = {
  gameId: string;
  buildId: string;
  commit: string;
  /** Of the archive, so that the same upload sent again is found. */
  sha256: string;
  by: string;
  at: string;
  /** `storing`: written before the files, so that what a stopped API left behind is found and deleted. */
  state: 'storing' | 'checking' | 'ready' | 'refused';
  tries: number;
  triedAt?: string;
  /** The last run stopped for a release's sake: no try, and the next run goes on to its end. */
  gaveWay?: boolean;
  refusal?: { check: string; detail?: string };
};

const PREFIX = 'build-upload:';
export const uploadKey = (buildId: string) => PREFIX + buildId;

export function uploadRecords({ sqlite }: Deps): UploadRecord[] {
  return sqlite
    .prepare<[string, string], { value: string }>('SELECT value FROM app_meta WHERE key >= ? AND key < ? ORDER BY key')
    .all(PREFIX, `${PREFIX}\u{10FFFF}`)
    .map(({ value }) => JSON.parse(value) as UploadRecord);
}

export function uploadRecord({ sqlite }: Deps, buildId: string): UploadRecord | undefined {
  const row = sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(uploadKey(buildId));
  return row && (JSON.parse(row.value) as UploadRecord);
}

export const saveUpload = ({ sqlite }: Deps, record: UploadRecord): void =>
  void sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(uploadKey(record.buildId), JSON.stringify(record));

export const forgetUpload = ({ sqlite }: Deps, buildId: string): void =>
  void sqlite.prepare('DELETE FROM app_meta WHERE key = ?').run(uploadKey(buildId));

export const uploadExpired = ({ at }: UploadRecord, now = Date.now()): boolean =>
  now - Date.parse(at) >= UPLOAD_DAYS * 24 * 60 * 60_000;

export const buildRow = (deps: AppDeps, buildId: string): BuildRow | undefined =>
  deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();

export const setBuild = (deps: AppDeps, buildId: string, values: Partial<BuildRow>): void =>
  void deps.db.update(schema.builds).set(values).where(eq(schema.builds.id, buildId)).run();

/** Whether a branch has this build; a release that broke off may have left it there, to be run again. */
export const isBranchBuild = (deps: AppDeps, buildId: string): boolean =>
  deps.db.select().from(schema.branches).where(eq(schema.branches.latestBuildId, buildId)).get() !== undefined;

/** Whether this build was uploaded and nobody released it yet: only its release may make it main's. */
export const isHeldUpload = (deps: AppDeps, buildId: string): boolean =>
  uploadRecord(deps, buildId) !== undefined && buildRow(deps, buildId)?.status === 'building';

/** Whether the game's editors may open this build although it is not released: an upload that nothing refused. */
export function isUploadPreview(deps: AppDeps, build: Pick<BuildRow, 'id' | 'status' | 'artifact'>): boolean {
  if (build.status !== 'building' || build.artifact !== 'present') return false;
  const record = uploadRecord(deps, build.id);
  return record !== undefined && ['checking', 'ready'].includes(record.state) && !uploadExpired(record);
}

export const uploadLock = (gameId: string) => `upload:${gameId}`;
/** `.staging` is never served, and the build sweep drops what a stopped API left in it. */
export const stagingName = () => `.upload.${randomUUID()}`;
