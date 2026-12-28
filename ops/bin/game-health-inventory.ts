import { DatabaseSync } from 'node:sqlite';

import type { HealthKey } from './game-health-state.ts';

export type HealthRow = {
  id: string;
  slug: string | null;
  build: string | null;
  releaseId: string | null;
  repairBuild?: string;
};

export function unavailableBuildKey(row: HealthRow): HealthKey {
  return {
    game: row.id,
    build: row.repairBuild || 'missing-build',
    release: row.releaseId || '',
    role: 'inventory',
    device: 'inventory',
  };
}

export function withoutHeldGames(rows: HealthRow[], holds: string[]): HealthRow[] {
  return rows.filter((row) => {
    if (!holds.includes(row.id) && (!row.slug || !holds.includes(row.slug))) return true;
    process.stdout.write(`${row.slug || row.id}: health check skipped (on hold)\n`);
    return false;
  });
}

export function validHealthRow(row: HealthRow, build: string | null): boolean {
  return [row.id, row.slug || row.id, ...(build ? [build] : []), ...(row.repairBuild ? [row.repairBuild] : [])].every(
    (value) => /^[A-Za-z0-9_-]+$/u.test(value),
  );
}

function columns(db: DatabaseSync, table: string): Set<string> {
  return new Set((db.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((column) => column.name));
}

function inventory(db: DatabaseSync, releaseGate: boolean, sweep: boolean): HealthRow[] {
  const required: Record<string, string[]> = {
    games: ['visibility', 'published_release_id'],
    branches: ['game_id', 'name', 'latest_build_id'],
    builds: ['id', 'game_id', 'status', 'artifact'],
    releases: ['id', 'game_id', 'build_id', 'snapshot_id'],
    override_snapshots: ['id', 'game_id', 'build_id'],
    app_meta: ['key', 'value'],
  };
  const complete = Object.entries(required).every(([table, names]) => {
    const available = columns(db, table);
    return names.every((name) => available.has(name));
  });
  // No player can see a game marked `test` (services/api/src/games/games.ts), whatever its name, so a sweep skips it.
  const tests = sweep && columns(db, 'games').has('test') ? ' and not g.test' : '';
  const filter = `g.delisted_at is null and g.release_state = 'released' and (g.slug is null or g.slug not like 'qa-%')${tests}`;
  if (!complete) {
    // Older databases and test fixtures may not have the release and artifact tables yet.
    const build = releaseGate
      ? '(select r.build_id from releases r where r.id = g.published_release_id and r.game_id = g.id)'
      : "(select br.latest_build_id from branches br where br.game_id = g.id and br.name = 'main')";
    const release = columns(db, 'games').has('published_release_id') ? 'g.published_release_id' : 'null';
    return db
      .prepare(
        `select g.id, g.slug, ${build} as build, ${release} as releaseId from games g where ${filter} order by g.slug, g.id`,
      )
      .all() as HealthRow[];
  }
  const rows = db
    .prepare(
      `
    with candidates as (
      select g.id, g.slug, g.visibility, r.id as releaseId, b.id as mainBuild,
        r.build_id as releaseCandidate, br.latest_build_id as mainCandidate,
        case when rb.id is not null and s.id is not null then rb.id end as sourceBuild,
        case when rb.status = 'tested' and rb.artifact = 'present' and s.build_id = rb.id
          and not exists (select 1 from app_meta m where m.key = 'game-release-check:' || rb.id and m.value = 'failed')
          then rb.id end as releaseBuild,
        exists (select 1 from app_meta m where m.key = 'game-failed-release:' || r.id) as releaseFailed
      from games g
      left join branches br on br.game_id = g.id and br.name = 'main'
      left join builds b on b.id = br.latest_build_id and b.game_id = g.id
        and b.status = 'tested' and b.artifact = 'present'
        and not exists (select 1 from app_meta m where m.key = 'game-release-check:' || b.id and m.value = 'failed')
      left join releases r on r.id = g.published_release_id and r.game_id = g.id
      left join builds rb on rb.id = r.build_id and rb.game_id = g.id
      left join override_snapshots s on s.id = r.snapshot_id and s.game_id = g.id
      where ${filter}
    ), serving as (
      select id, slug, releaseId, sourceBuild,
        case when ? then releaseCandidate else mainCandidate end as repairBuild,
        case when ? then releaseBuild
          when visibility = 'listed' and releaseBuild is not null and not releaseFailed then releaseBuild
          else mainBuild end as build
      from candidates
    )
    select id, slug, build, case when build is null or build = sourceBuild then releaseId end as releaseId, repairBuild
    from serving order by slug, id
  `,
    )
    .all(releaseGate ? 1 : 0, releaseGate ? 1 : 0) as (Omit<HealthRow, 'repairBuild'> & {
    repairBuild: string | null;
  })[];
  return rows.map(({ repairBuild, ...row }) => (!row.build && repairBuild ? { ...row, repairBuild } : row));
}

export function healthRows(
  dbPath: string,
  releaseGate: boolean,
  game?: string,
  build?: string,
  holds: string[] = [],
): { rows: HealthRow[]; deferred?: string } {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    let rows = inventory(db, releaseGate, !game);
    if (game) {
      rows = rows.filter((row) => row.slug === game || row.id === game);
      if (!rows.length) {
        const comingSoon = db
          .prepare(
            "select 1 from games where (id = ? or slug = ?) and release_state = 'coming_soon' and delisted_at is null",
          )
          .get(game, game);
        if (comingSoon) return { rows: [], deferred: 'coming-soon game: health check deferred until activation' };
        throw new Error('published game not found');
      }
      if (build && !holds.includes(rows[0]!.id) && !(rows[0]!.slug && holds.includes(rows[0]!.slug))) {
        if (!db.prepare('select 1 from builds where id = ? and game_id = ?').get(build, rows[0]!.id))
          throw new Error('published build not found');
        if (rows[0]!.build !== build && !(rows[0]!.build === null && rows[0]!.repairBuild === build))
          return { rows: [], deferred: 'release already superseded; targeted health check skipped' };
      }
    }
    return { rows };
  } finally {
    db.close();
  }
}

export function currentBuild(dbPath: string, releaseGate: boolean, key: HealthKey, holds: string[]): boolean {
  const row = healthRows(dbPath, releaseGate, key.game, key.build, holds).rows[0];
  return row?.build === key.build && (row.releaseId || '') === key.release;
}
