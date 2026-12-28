import { ChangeNoteSchema, type ChangeNote } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { BuildReleaseNotesSchema } from '../builds/release-notes.js';

import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';
import { sanitizeChangelog } from './changelog-policy.js';
import { editNotes } from './edit-notes.js';
import type { ReleaseRuntime } from './service.js';
import { nextReleaseVersion } from './tag-reservations.js';

export type Changelog = { summary: string; items: ChangeNote[] };
export type PreparedChangelog = { changelog: Changelog; noteIds: string[]; impact: NonNullable<ChangeNote['impact']> };
type BuildRow = typeof schema.builds.$inferSelect;

function requireBuild(deps: AppDeps, gameId: string, buildId: string): BuildRow {
  const build = deps.db
    .select()
    .from(schema.builds)
    .where(and(eq(schema.builds.id, buildId), eq(schema.builds.gameId, gameId)))
    .get();
  if (!build) throw new ReleaseError('build_not_found', 404);
  return build;
}

export function requireGameBranch(deps: AppDeps, gameId: string, branchId: string) {
  const branch = deps.db
    .select()
    .from(schema.branches)
    .where(and(eq(schema.branches.id, branchId), eq(schema.branches.gameId, gameId)))
    .get();
  if (!branch) throw new ReleaseError('branch_not_found', 404);
  return branch;
}

export function requireMainBuild(deps: AppDeps, gameId: string, buildId: string) {
  const build = requireBuild(deps, gameId, buildId);
  if (build.status !== 'tested') throw new ReleaseError('not_tested', 409);
  if (build.artifact !== 'present') throw new ReleaseError('artifact_missing', 409);
  if (requireGameBranch(deps, gameId, build.branchId).name !== 'main') throw new ReleaseError('not_main', 409);
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game) throw new ReleaseError('game_not_found', 404);
  return { build, game };
}

function lintText(text: string): string {
  const unsafe = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|(?:https?:\/\/|www\.)\S+|(^|\s)@[A-Z0-9_]+\b/i;
  return unsafe.test(text) ? '(edited)' : text.trim();
}

function impactOf(notes: ChangeNote[]): NonNullable<ChangeNote['impact']> {
  if (notes.some((note) => note.impact === 'major')) return 'major';
  if (notes.some((note) => note.impact === 'minor' || (!note.impact && note.kind === 'add'))) return 'minor';
  return 'patch';
}

function buildNotes(deps: AppDeps, gameId: string, buildId: string): ChangeNote[] {
  const row = deps.db
    .select({ notes: schema.builds.releaseNotesJson, sha: schema.builds.gitSha })
    .from(schema.builds)
    .where(and(eq(schema.builds.id, buildId), eq(schema.builds.gameId, gameId)))
    .get();
  if (!row?.notes) return [];
  try {
    const parsed = BuildReleaseNotesSchema.safeParse(JSON.parse(row.notes));
    if (!parsed.success) throw new ReleaseError('release_notes_invalid', 422);
    const { baseReleaseId, entries } = parsed.data;
    const current = deps.sqlite
      .prepare<[string], { id: string; seq: number; buildId: string; sha: string }>(
        'SELECT r.id, r.seq, r.build_id AS buildId, b.git_sha AS sha FROM games g JOIN releases r ON r.id = g.published_release_id AND r.game_id = g.id JOIN builds b ON b.id = r.build_id WHERE g.id = ?',
      )
      .get(gameId);
    if (current?.buildId === buildId || (entries.length === 0 && current?.sha === row.sha)) return [];
    if ((current?.id ?? null) === baseReleaseId) return entries;
    if (!current) throw new ReleaseError('release_notes_stale', 409);
    type Shipped = { id: string; kind: string; previous: string | null; json: string; entries: number | null };
    const find = deps.sqlite.prepare<[string, string], Shipped>(
      `SELECT r.id, r.kind, r.predecessor_release_id AS previous, COALESCE(f.changelog_json, r.changelog_json) AS json,
              json_array_length(b.release_notes_json, '$.entries') AS entries
       FROM releases r JOIN builds b ON b.id = r.build_id
       LEFT JOIN release_changelog_backfills f ON f.release_id = r.id
       WHERE r.id = ? AND r.game_id = ?`,
    );
    const between: Shipped[] = [];
    const visited = new Set<string>();
    let cursor: string | null = current.id;
    while (cursor !== baseReleaseId) {
      if (!cursor || visited.has(cursor) || visited.size >= 10_000) throw new ReleaseError('release_notes_stale', 409);
      visited.add(cursor);
      const release = find.get(cursor, gameId);
      if (!release) throw new ReleaseError('release_notes_stale', 409);
      between.push(release);
      cursor = release.previous;
    }
    const available = new Set(entries.map((note) => note.source).filter(Boolean));
    const consumed = new Set<string>();
    for (const release of between) {
      const notes = ChangeNoteSchema.strict()
        .array()
        .safeParse((JSON.parse(release.json) as Changelog).items);
      /* Without notes, a release is a rollback, too old to have any, or of a build with nothing to say. */
      const nothingToSay = release.kind === 'publish' && release.entries === 0;
      if (!notes.success || (!notes.data.length && !nothingToSay)) throw new ReleaseError('release_notes_stale', 409);
      for (const note of notes.data) {
        /* A change from the editor is never one of the build's own notes. */
        if (note.txId) continue;
        if (note.source && available.has(note.source)) {
          const newer = entries.find((item) => item.source === note.source);
          if (!note.revision || !newer?.revision || note.revision === newer.revision) consumed.add(note.source);
          continue;
        }
        const matches = entries.filter(
          (item) =>
            item.source &&
            !consumed.has(item.source) &&
            item.text === note.text &&
            item.kind === note.kind &&
            item.impact === note.impact,
        );
        if (matches.length !== 1 || !note.source?.startsWith('commit:'))
          throw new ReleaseError('release_notes_stale', 409);
        consumed.add(matches[0]!.source!);
      }
    }
    return entries.filter((note) => !note.source || !consumed.has(note.source));
  } catch (error) {
    if (error instanceof ReleaseError) throw error;
    throw new ReleaseError('release_notes_invalid', 422);
  }
}

async function assembleChangelog(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
): Promise<PreparedChangelog> {
  const build = requireBuild(deps, gameId, buildId);
  const noteRows = deps.db
    .select()
    .from(schema.changeNotes)
    .where(
      and(
        eq(schema.changeNotes.gameId, gameId),
        isNull(schema.changeNotes.releaseId),
        build.jobId
          ? or(isNull(schema.changeNotes.jobId), eq(schema.changeNotes.jobId, build.jobId))
          : isNull(schema.changeNotes.jobId),
      ),
    )
    .orderBy(asc(schema.changeNotes.createdAt), asc(schema.changeNotes.id))
    .all();
  const notes = noteRows.map((note) => ({
    ...(note.jobId ? { jobId: note.jobId } : {}),
    ...(note.txId ? { txId: note.txId } : {}),
    kind: note.kind,
    ...(note.source ? { source: note.source } : {}),
    ...(note.impact ? { impact: note.impact } : {}),
    ...(note.url ? { url: note.url } : {}),
    text: lintText(note.text),
  }));
  // After a rollback players are without the later changes again, so these are listed once more.
  const live = eq(schema.releases.id, sql`(SELECT published_release_id FROM games WHERE id = ${gameId})`);
  const released = deps.db
    .select({ headRev: schema.overrideSnapshots.headRev, buildId: schema.releases.buildId })
    .from(schema.releases)
    .innerJoin(schema.overrideSnapshots, eq(schema.overrideSnapshots.id, schema.releases.snapshotId))
    .where(and(eq(schema.releases.gameId, gameId), or(live, eq(schema.releases.kind, 'publish'))))
    .orderBy(desc(live), desc(schema.releases.seq))
    .get();
  const afterRev = released?.headRev ?? 0;
  const edits = await editNotes(deps, runtime.source, build, afterRev, !released || released.buildId === build.id);
  const seenSources = new Set<string>();
  const seenText = new Set<string>();
  const candidates = [
    ...buildNotes(deps, gameId, buildId).map((note) => ({ ...note, text: lintText(note.text) })),
    ...notes,
    ...edits,
  ];
  const items = candidates.filter((note) => {
    const text = note.text.trim().toLocaleLowerCase();
    const source = 'source' in note ? note.source : undefined;
    if (source ? seenSources.has(source) : seenText.has(text)) return false;
    if (source) seenSources.add(source);
    seenText.add(text);
    return true;
  });
  return {
    changelog: { summary: items[0]?.text ?? 'Updates', items },
    noteIds: noteRows.map(({ id }) => id),
    impact: impactOf(candidates),
  };
}

export async function preparePublish(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
  changelog?: Changelog,
): Promise<{ version: string; prepared: PreparedChangelog }> {
  const generated = await assembleChangelog(deps, runtime, gameId, buildId);
  const selected = sanitizeChangelog(deps, gameId, changelog ?? generated.changelog);
  const selectedImpact = impactOf(selected.items);
  const impacts = ['patch', 'minor', 'major'] as const;
  const impact = impacts[Math.max(impacts.indexOf(generated.impact), impacts.indexOf(selectedImpact))]!;
  const prepared = { ...generated, changelog: selected, impact };
  return { version: nextReleaseVersion(deps, gameId, impact), prepared };
}

export async function publishPreview(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; buildId: string },
) {
  const { build, game } = requireMainBuild(deps, input.gameId, input.buildId);
  if (!build.releaseNotesJson) throw new ReleaseError('release_notes_missing', 409);
  // Read before the list, so that a change which comes in between is refused instead of released unseen.
  const { headRev: rev } = requireGameBranch(deps, input.gameId, build.branchId);
  const { version, prepared } = await preparePublish(deps, runtime, input.gameId, input.buildId);
  return { version, rev, liveReleaseId: game.publishedReleaseId, changelog: prepared.changelog };
}

export function requireRollbackTarget(deps: AppDeps, gameId: string, releaseId: string) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game) throw new ReleaseError('game_not_found', 404);
  const target = deps.db
    .select()
    .from(schema.releases)
    .where(and(eq(schema.releases.id, releaseId), eq(schema.releases.gameId, gameId)))
    .get();
  if (!target) throw new ReleaseError('release_not_found', 404);
  const snapshot = deps.db
    .select()
    .from(schema.overrideSnapshots)
    .where(eq(schema.overrideSnapshots.id, target.snapshotId))
    .get();
  const build = deps.db.select().from(schema.builds).where(eq(schema.builds.id, target.buildId)).get();
  const foldSha = snapshot?.foldSha;
  if (!snapshot || !foldSha || !build) throw new ReleaseError('release_incomplete', 409);
  return { game, target, snapshot: { ...snapshot, foldSha }, build };
}

/** The saves that load in the live version and will not in `build`: none between two versions with the same saves. */
export async function affectedSaves(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  build: BuildRow,
): Promise<number | null> {
  const live = deps.db
    .select({ schema: schema.builds.saveSchemaVersion })
    .from(schema.games)
    .innerJoin(schema.releases, eq(schema.releases.id, schema.games.publishedReleaseId))
    .innerJoin(schema.builds, eq(schema.builds.id, schema.releases.buildId))
    .where(eq(schema.games.id, gameId))
    .get();
  if (live && live.schema <= build.saveSchemaVersion) return 0;
  const [then, now] = await Promise.all([
    runtime.countSavesAboveSchema(gameId, build.saveSchemaVersion),
    live ? runtime.countSavesAboveSchema(gameId, live.schema) : 0,
  ]);
  return then === null || now === null ? null : then - now;
}

export async function rollbackPreview(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; releaseId: string },
) {
  const { build } = requireRollbackTarget(deps, input.gameId, input.releaseId);
  return { affectedSaves: await affectedSaves(deps, runtime, input.gameId, build) };
}
