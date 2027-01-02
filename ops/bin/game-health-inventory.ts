import { DatabaseSync } from 'node:sqlite';

import { memberGames, roles, sessionEmail, type HealthKey, type HealthRole } from './game-health-state.ts';

export type HealthRow = {
  id: string;
  slug: string | null;
  build: string | null;
  releaseId: string | null;
  repairBuild?: string;
  /** The accounts that open the game, in the order of `roles`: the ones that may see it. */
  roles: HealthRole[];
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

/** The games to open, with a line for whatever is left out: a game on hold, or the accounts that may not see one. */
export function gamesToOpen(rows: HealthRow[], holds: string[]): HealthRow[] {
  return rows.filter((row) => {
    const held = holds.includes(row.id) || (!!row.slug && holds.includes(row.slug));
    if (held) process.stdout.write(`${row.slug || row.id}: health check skipped (on hold)\n`);
    else if (row.roles.length < roles.length)
      process.stdout.write(`${row.slug || row.id}: private, opened only as ${row.roles.join(' and ')}\n`);
    return !held;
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

/* The API answers 404 to an account that may not see a private game, which is no fault of the game (#3749). Its owner
 * and every admin see it, so the admin always opens it. The player and the maker open it only when they were given
 * access or every account was (OGM_MEMBER_GAMES), by the API's own rule: `authorize` in packages/policy, where Hide
 * outranks both. */
function rolesThatSee(db: DatabaseSync, game: string): HealthRole[] {
  const invited = db.prepare(`
    select 1 from user u left join game_access a on a.game_id = :game and a.email = lower(u.email)
    where lower(u.email) = :email and case a.access when 'hide' then 0 when 'play' then 1 when 'edit' then 1
      else :member or exists (select 1 from game_grants g where g.game_id = :game and g.user_id = u.id)
        or exists (select 1 from game_early_access e where e.game_id = :game and e.user_id = u.id) end`);
  const member = memberGames().includes(game) ? 1 : 0;
  return roles.filter((role) => {
    if (role === 'admin') return true;
    const email = sessionEmail(game, role);
    return !!email && !!invited.get({ game, email, member });
  });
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
  // Only test accounts can see a game marked `test` (services/api/src/games/games.ts), whatever its name, so a sweep skips it.
  const hasTest = columns(db, 'games').has('test');
  const tests = sweep && hasTest ? ' and not g.test' : '';
  const filter = `g.delisted_at is null and g.release_state = 'released' and (g.slug is null or g.slug not like 'qa-%')${tests}`;
  if (!complete) {
    // Older databases and test fixtures may not have the release and artifact tables yet.
    const build = releaseGate
      ? '(select r.build_id from releases r where r.id = g.published_release_id and r.game_id = g.id)'
      : "(select br.latest_build_id from branches br where br.game_id = g.id and br.name = 'main')";
    const release = columns(db, 'games').has('published_release_id') ? 'g.published_release_id' : 'null';
    const rows = db
      .prepare(
        `select g.id, g.slug, ${build} as build, ${release} as releaseId from games g where ${filter} order by g.slug, g.id`,
      )
      .all() as Omit<HealthRow, 'roles'>[];
    return rows.map((row) => ({ ...row, roles: [...roles] }));
  }
  // A private game that never had a build is still being made: a sweep has nothing to open yet.
  const unbuilt = sweep
    ? " and not (g.visibility = 'private' and g.published_release_id is null and br.latest_build_id is null)"
    : '';
  const rows = db
    .prepare(
      `
    with candidates as (
      select g.id, g.slug, g.visibility, ${hasTest ? 'g.test' : '0'} as test, r.id as releaseId, b.id as mainBuild,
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
      where ${filter}${unbuilt}
    ), serving as (
      select id, slug, visibility, test, releaseId, sourceBuild,
        case when ? then releaseCandidate else mainCandidate end as repairBuild,
        case when ? then releaseBuild
          when visibility = 'listed' and releaseBuild is not null and not releaseFailed then releaseBuild
          else mainBuild end as build
      from candidates
    )
    select id, slug, visibility, test, build, repairBuild,
      case when build is null or build = sourceBuild then releaseId end as releaseId
    from serving order by slug, id
  `,
    )
    .all(releaseGate ? 1 : 0, releaseGate ? 1 : 0) as (Omit<HealthRow, 'repairBuild' | 'roles'> & {
    visibility: string;
    test: number;
    repairBuild: string | null;
  })[];
  return rows.map(({ visibility, test, repairBuild, ...row }) => ({
    ...row,
    ...(!row.build && repairBuild ? { repairBuild } : {}),
    // A test game is checked only by name, and then with every account.
    roles: visibility === 'private' && !test ? rolesThatSee(db, row.id) : [...roles],
  }));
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
  return (
    row?.build === key.build && (row.releaseId || '') === key.release && row.roles.some((role) => role === key.role)
  );
}
