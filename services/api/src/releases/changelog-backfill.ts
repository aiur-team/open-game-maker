import type { ChangeNote } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';
import { sanitizeChangelog } from './changelog-policy.js';
import type { Changelog } from './preview.js';

type Row = {
  id: string;
  seq: number;
  version: string;
  kind: 'publish' | 'rollback';
  sha: string;
  sourceSha: string | null;
  tag: string;
  backfilled: number;
  changelog: string;
};
export type BackfillEntry = { id: string; sha: string; items: ChangeNote[] };

export function changelogCandidates(deps: AppDeps, gameId: string) {
  return deps.sqlite
    .prepare<[string], Row>(
      `SELECT r.id, r.seq, r.version, r.kind, b.git_sha AS sha, r.git_tag AS tag,
       CASE WHEN r.source_sha IS NOT NULL THEN r.source_sha WHEN r.kind = 'publish' THEN COALESCE(s.fold_sha, b.git_sha) ELSE NULL END AS sourceSha,
       (f.release_id IS NOT NULL) AS backfilled, COALESCE(f.changelog_json, r.changelog_json) AS changelog
     FROM releases r JOIN builds b ON b.id = r.build_id AND b.game_id = r.game_id
     JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id
     LEFT JOIN release_changelog_backfills f ON f.release_id = r.id
     WHERE r.game_id = ? ORDER BY r.seq DESC LIMIT 51`,
    )
    .all(gameId)
    .reverse()
    .map((row) => {
      let changelog: Changelog;
      try {
        changelog = JSON.parse(row.changelog) as Changelog;
      } catch {
        throw new ReleaseError('release_notes_invalid', 422);
      }
      if (!changelog || !Array.isArray(changelog.items) || typeof changelog.summary !== 'string')
        throw new ReleaseError('release_notes_invalid', 422);
      return {
        id: row.id,
        seq: row.seq,
        version: row.version,
        kind: row.kind,
        sha: row.sha,
        sourceSha: row.sourceSha,
        tag: row.tag,
        backfilled: Boolean(row.backfilled),
      };
    });
}

/** Fill only missing notes, and only for the exact release/build observed by the caller. */
export function applyChangelogBackfill(deps: AppDeps, gameId: string, entries: BackfillEntry[]): number {
  return deps.sqlite
    .transaction(() => {
      let updated = 0;
      for (const entry of entries) {
        const row = deps.sqlite
          .prepare<[string, string], Row>(
            `SELECT r.id, r.seq, r.version, r.kind, b.git_sha AS sha, r.git_tag AS tag,
       CASE WHEN r.source_sha IS NOT NULL THEN r.source_sha WHEN r.kind = 'publish' THEN COALESCE(s.fold_sha, b.git_sha) ELSE NULL END AS sourceSha,
       (f.release_id IS NOT NULL) AS backfilled, COALESCE(f.changelog_json, r.changelog_json) AS changelog
         FROM releases r JOIN builds b ON b.id = r.build_id AND b.game_id = r.game_id
     JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id
         LEFT JOIN release_changelog_backfills f ON f.release_id = r.id
         WHERE r.id = ? AND r.game_id = ?`,
          )
          .get(entry.id, gameId);
        if (!row || row.sha !== entry.sha || row.kind !== 'publish') throw new ReleaseError('release_changed', 409);
        let current: Changelog;
        try {
          current = JSON.parse(row.changelog) as Changelog;
        } catch {
          throw new ReleaseError('release_notes_invalid', 422);
        }
        if (!current || !Array.isArray(current.items) || typeof current.summary !== 'string')
          throw new ReleaseError('release_notes_invalid', 422);
        if (row.backfilled || !entry.items.length) continue;
        const sources = new Set(current.items.flatMap((item) => (item.source ? [item.source] : [])));
        const texts = new Set(current.items.map((item) => item.text.trim().toLocaleLowerCase()));
        const added = entry.items.filter((item) => {
          const text = item.text.trim().toLocaleLowerCase();
          if (item.source ? sources.has(item.source) : texts.has(text)) return false;
          if (item.source) sources.add(item.source);
          texts.add(text);
          return true;
        });
        const items = sanitizeChangelog(deps, gameId, { summary: '', items: [...current.items, ...added] }).items;
        const summary = current.summary === 'Updates' ? items[0]!.text : current.summary;
        deps.sqlite
          .prepare('INSERT INTO release_changelog_backfills (release_id, changelog_json) VALUES (?, ?)')
          .run(entry.id, JSON.stringify({ summary, items }));
        updated += 1;
      }
      return updated;
    })
    .immediate();
}

export function releaseBackfills(deps: AppDeps, gameId: string) {
  return new Map(
    deps.db
      .select({ id: schema.releaseChangelogBackfills.releaseId, json: schema.releaseChangelogBackfills.changelogJson })
      .from(schema.releaseChangelogBackfills)
      .innerJoin(schema.releases, eq(schema.releases.id, schema.releaseChangelogBackfills.releaseId))
      .where(eq(schema.releases.gameId, gameId))
      .all()
      .map(({ id, json }) => [id, json]),
  );
}
