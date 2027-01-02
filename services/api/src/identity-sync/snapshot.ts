import { createHash } from 'node:crypto';

import { isQaAddedBy } from '@ogm/contracts';
import type { Sqlite } from '@ogm/db';

// Prod owns accounts, the allow list and game grants; the studio (NUC) pulls a copy of them (#3322). Sessions, account
// tokens, passkeys, saves, scores and room history never leave prod.
// ponytail: a full snapshot per change, keyed by its hash. Fine for a family-sized instance; move to a per-row change
// log once the identity tables hold thousands of rows.

type Value = string | number | null;
export type Row = Record<string, Value>;

// Fixed column lists: SQL is built only from these names, never from payload keys.
const tables = {
  user: {
    keys: ['id'],
    cols: ['id', 'name', 'name_setup_required', 'email', 'email_verified', 'image', 'created_at', 'updated_at'],
  },
  allowed_users: { keys: ['email'], cols: ['email', 'role', 'added_by', 'added_at'] },
  games: { keys: ['id'], cols: ['id', 'owner_id'] },
  game_owners: { keys: ['game_id', 'user_id'], cols: ['game_id', 'user_id', 'added_by', 'added_at'] },
  game_access: { keys: ['game_id', 'email'], cols: ['game_id', 'email', 'access', 'updated_by', 'updated_at'] },
  game_early_access: { keys: ['game_id', 'user_id'], cols: ['game_id', 'user_id'] },
  invitations: {
    keys: ['id'],
    cols: [
      'id',
      'kind',
      'email',
      'game_id',
      'room_id',
      'inviter_id',
      'expires_at',
      'accepted_at',
      'accepted_by',
      'revoked_at',
      'created_at',
    ],
  },
  game_grants: { keys: ['game_id', 'user_id'], cols: ['game_id', 'user_id', 'source_invite_id'] },
} as const;

type Table = keyof typeof tables;
/** A prod from before further owners (#5063) says nothing about them; the studio then keeps its own. */
export type IdentitySnapshot = Record<Exclude<Table, 'game_owners'>, Row[]> & { game_owners?: Row[] };
const tableNames = Object.keys(tables) as Table[];

function selectAll(sqlite: Sqlite, table: Table, where = ''): Row[] {
  const { keys, cols } = tables[table];
  return sqlite
    .prepare(`SELECT ${cols.join(', ')} FROM "${table}" ${where} ORDER BY ${keys.join(', ')}`)
    .all() as Row[];
}

export function readIdentitySnapshot(sqlite: Sqlite): IdentitySnapshot {
  return {
    user: selectAll(sqlite, 'user'),
    // QA accounts are per host (their address names the app origin), so each side keeps its own.
    allowed_users: selectAll(sqlite, 'allowed_users').filter((row) => !isQaAddedBy(String(row.added_by))),
    games: selectAll(sqlite, 'games'),
    game_owners: selectAll(sqlite, 'game_owners'),
    game_access: selectAll(sqlite, 'game_access'),
    game_early_access: selectAll(sqlite, 'game_early_access'),
    // Only the invitations a grant names: game_grants.source_invite_id is a foreign key.
    invitations: selectAll(sqlite, 'invitations', 'WHERE id IN (SELECT source_invite_id FROM game_grants)'),
    game_grants: selectAll(sqlite, 'game_grants'),
  };
}

export function snapshotCursor(snapshot: IdentitySnapshot): string {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

// Throws unless every table is an array of rows holding exactly its columns as scalars.
export function parseSnapshot(input: unknown): IdentitySnapshot {
  const bad = (why: string) => new Error(`identity snapshot: ${why}`);
  if (typeof input !== 'object' || input === null) throw bad('not an object');
  const snapshot = input as Record<string, unknown>;
  for (const table of tableNames) {
    const rows = snapshot[table];
    if (table === 'game_owners' && rows === undefined) continue;
    if (!Array.isArray(rows)) throw bad(`${table} is not a list`);
    for (const row of rows as unknown[]) {
      if (typeof row !== 'object' || row === null) throw bad(`${table} row is not an object`);
      for (const col of tables[table].cols) {
        const value = (row as Row)[col];
        if (!(value === null || typeof value === 'string' || typeof value === 'number')) throw bad(`${table}.${col}`);
      }
    }
  }
  // Every account lives on prod; an empty list means a broken or wrong source, not a wipe.
  if ((snapshot.user as unknown[]).length === 0) throw bad('no users');
  return snapshot as IdentitySnapshot;
}

function upsert(sqlite: Sqlite, table: Table, row: Row, onInsert: Row = {}): void {
  const { keys, cols } = tables[table];
  const insertCols = [...cols, ...Object.keys(onInsert)];
  const updates = cols.filter((col) => !(keys as readonly string[]).includes(col));
  const conflict = updates.length
    ? `UPDATE SET ${updates.map((col) => `${col} = excluded.${col}`).join(', ')}`
    : 'NOTHING';
  sqlite
    .prepare(
      `INSERT INTO "${table}" (${insertCols.join(', ')}) VALUES (${insertCols.map((col) => `@${col}`).join(', ')})
       ON CONFLICT (${keys.join(', ')}) DO ${conflict}`,
    )
    .run(Object.fromEntries(insertCols.map((col) => [col, onInsert[col] ?? row[col]])));
}

// Replaces the studio's copy of every prod game's grants with prod's: anything prod no longer has (a revoked grant)
// goes. Games only the studio has (drafts) keep theirs.
function mirrorGameRows(sqlite: Sqlite, table: Table, rows: Row[], prodGames: Set<string>, localGames: Set<string>) {
  const clear = sqlite.prepare(`DELETE FROM "${table}" WHERE game_id = ?`);
  for (const game of prodGames) clear.run(game);
  for (const row of rows) if (localGames.has(String(row.game_id))) upsert(sqlite, table, row);
}

export type ApplyResult = Record<Table, number>;

// One transaction: users upsert, the non-QA allow list and prod games' grants are mirrored, and game owners follow prod.
export function applyIdentitySnapshot(sqlite: Sqlite, snapshot: IdentitySnapshot): ApplyResult {
  return sqlite.transaction(() => {
    // ponytail: users are never deleted here (a delete cascades sessions); removing access is the allow list's job.
    const dropLocalTwin = sqlite.prepare('DELETE FROM "user" WHERE lower(email) = lower(?) AND id <> ?');
    for (const row of snapshot.user) {
      // A local-only account holding the same address would block the prod row's unique email.
      dropLocalTwin.run(row.email, row.id);
      upsert(sqlite, 'user', row);
    }

    const keep = new Set(snapshot.allowed_users.map((row) => String(row.email)));
    const dropAllowed = sqlite.prepare('DELETE FROM allowed_users WHERE email = ?');
    for (const row of selectAll(sqlite, 'allowed_users'))
      if (!isQaAddedBy(String(row.added_by)) && !keep.has(String(row.email))) dropAllowed.run(row.email);
    for (const row of snapshot.allowed_users) upsert(sqlite, 'allowed_users', row);

    const localGames = new Set(selectAll(sqlite, 'games').map((row) => String(row.id)));
    const prodGames = new Set(snapshot.games.map((row) => String(row.id)).filter((id) => localGames.has(id)));
    const setOwner = sqlite.prepare('UPDATE games SET owner_id = @owner_id WHERE id = @id AND owner_id <> @owner_id');
    for (const row of snapshot.games) if (localGames.has(String(row.id))) setOwner.run(row);

    // A synced invitation can never be redeemed here: its token hash is replaced by a marker.
    for (const row of snapshot.invitations)
      if (localGames.has(String(row.game_id))) upsert(sqlite, 'invitations', row, { token_hash: `synced:${row.id}` });
    if (snapshot.game_owners) mirrorGameRows(sqlite, 'game_owners', snapshot.game_owners, prodGames, localGames);
    mirrorGameRows(sqlite, 'game_access', snapshot.game_access, prodGames, localGames);
    mirrorGameRows(sqlite, 'game_early_access', snapshot.game_early_access, prodGames, localGames);
    mirrorGameRows(sqlite, 'game_grants', snapshot.game_grants, prodGames, localGames);

    return Object.fromEntries(tableNames.map((table) => [table, snapshot[table]?.length ?? 0])) as ApplyResult;
  })();
}
