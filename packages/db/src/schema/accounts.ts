import { sql } from 'drizzle-orm';
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { user } from './auth.js';

const createdAt = () => text('created_at').notNull();
type LogoReservation = { title: string; expiresAt: number };

export const games = sqliteTable(
  'games',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    title: text('title').notNull(),
    newGameLogo: text('new_game_logo', { mode: 'json' }).$type<{
      requestId: string;
      index: number | null;
      fallbackRequestId?: string;
      awaitingRequest?: LogoReservation;
      awaitingFallback?: LogoReservation;
      fallbacks?: { requestId: string; awaiting?: LogoReservation }[];
      /** The Background tab's pick, a separate layer under the logo. */
      background?: string;
    }>(),
    creatorName: text('creator_name'),
    // The shareable URL segment. Unique per instance, nullable only for rows written before slugs existed.
    slug: text('slug'),
    visibility: text('visibility', { enum: ['listed', 'private'] }).notNull(),
    releaseState: text('release_state', { enum: ['released', 'coming_soon'] })
      .notNull()
      .default('released'),
    githubOwner: text('github_owner'),
    githubRepo: text('github_repo'),
    // The game's folder inside the instance repository (`games/<slug>`), fixed for the life of the game so renaming
    // the game never moves its history.
    githubPath: text('github_path'),
    repoVisibility: text('repo_visibility', { enum: ['public', 'private'] }).notNull(),
    repoUrl: text('repo_url'),
    publishedReleaseId: text('published_release_id'),
    forkedFromGameId: text('forked_from_game_id'),
    forkedFromReleaseId: text('forked_from_release_id'),
    forkable: integer('forkable', { mode: 'boolean' }).notNull().default(true),
    // What the author of a game made elsewhere says about copies, as the operator recorded it (#4714). Such a game has no
    // fork while this is null; a fork takes the terms of its original.
    copyTerms: text('copy_terms', { mode: 'json' }).$type<{ copies: 'allowed' | 'forbidden'; reason: string }>(),
    /** The owner lets everyone read what isn't released yet, when the repository is public (#4912). */
    unreleasedInGit: integer('unreleased_in_git', { mode: 'boolean' }).notNull().default(false),
    demo: integer('demo', { mode: 'boolean' }).notNull().default(false),
    // Made by a QA account (#2950): no other account's lists show it.
    test: integer('test', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    delistedAt: text('delisted_at'),
  },
  (table) => [
    index('games_owner_id_index').on(table.ownerId),
    uniqueIndex('games_slug_unique').on(table.slug),
    check('games_visibility_check', sql`${table.visibility} IN ('listed', 'private')`),
    check('games_repo_visibility_check', sql`${table.repoVisibility} IN ('public', 'private')`),
    check(
      'games_fork_provenance_check',
      sql`(${table.forkedFromGameId} IS NULL AND ${table.forkedFromReleaseId} IS NULL) OR (${table.forkedFromGameId} IS NOT NULL AND ${table.forkedFromReleaseId} IS NOT NULL)`,
    ),
    check('games_forkable_check', sql`${table.forkable} IN (0, 1)`),
  ],
);

export const newGameLogoRequests = sqliteTable(
  'new_game_logo_requests',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    title: text('title').notNull(),
    lookId: text('look_id'),
    vibe: text('vibe'),
    // Kevin, 2026-12-20: the step's Logo and Background tabs each have their own conversation. A chosen background
    // gets a vertical variant made from it in the background, with no second approval.
    kind: text('kind', { enum: ['logo', 'background', 'background-portrait'] })
      .notNull()
      .default('logo'),
    // A background whose middle is too busy is rendered once more (core #3049).
    attempt: integer('attempt').notNull().default(0),
    createdAt: createdAt(),
    status: text('status', { enum: ['pending', 'ready', 'failed', 'fallback'] }).notNull(),
    generated: text('generated', { mode: 'json' }).$type<{
      hashes: Array<`sha256:${string}`>;
      source: string;
      /** Parallel to `hashes`: each option's asset-provenance receipt and the broker's (core #3218). */
      provenance?: Array<{ receipt: Record<string, unknown>; candidate: Record<string, unknown> | null } | undefined>;
    }>(),
  },
  (table) => [index('new_game_logo_requests_owner_created').on(table.ownerId, table.createdAt)],
);

// Every slug a game has ever had, so a renamed game still opens from the link someone already shared. `slug` is the
// primary key because a slug belongs to exactly one game for the life of the instance (#513).
export const gameSlugs = sqliteTable(
  'game_slugs',
  {
    slug: text('slug').primaryKey(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (table) => [index('game_slugs_game_id_index').on(table.gameId)],
);

export const githubConnections = sqliteTable('github_connections', {
  userId: text('user_id').primaryKey(),
  login: text('login').notNull(),
  installationId: text('installation_id').notNull(),
  connectedAt: text('connected_at').notNull(),
});

// Play and room invitations only: accounts come from the allow list (core#2272).
export const invitations = sqliteTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['play', 'room'] }).notNull(),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull(),
    roomCode: text('room_code'),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    roomId: text('room_id'),
    inviterId: text('inviter_id').notNull(),
    expiresAt: text('expires_at').notNull(),
    acceptedAt: text('accepted_at'),
    acceptedBy: text('accepted_by'),
    revokedAt: text('revoked_at'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('invitations_token_hash_unique').on(table.tokenHash),
    uniqueIndex('invitations_room_code_unique').on(table.roomCode),
    index('invitations_email_index').on(table.email),
    index('invitations_inviter_created_index').on(table.inviterId, table.createdAt),
    check('invitations_kind_check', sql`${table.kind} IN ('play', 'room')`),
    check(
      'invitations_target_check',
      sql`(${table.kind} = 'play' AND ${table.roomId} IS NULL) OR (${table.kind} = 'room' AND ${table.roomId} IS NOT NULL)`,
    ),
  ],
);

export const gameGrants = sqliteTable(
  'game_grants',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    sourceInviteId: text('source_invite_id')
      .notNull()
      .references(() => invitations.id),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.userId] }), index('game_grants_user_index').on(table.userId)],
);

// Who owns a game beside its main owner (`games.owner_id`), with the same rights (#5063).
export const gameOwners = sqliteTable(
  'game_owners',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    addedBy: text('added_by').notNull(),
    addedAt: text('added_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.userId] }), index('game_owners_user_index').on(table.userId)],
);

// Owner-managed access is separate from invitation grants, so an explicit Hide can override an older invite.
export const gameAccess = sqliteTable(
  'game_access',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    access: text('access', { enum: ['hide', 'play', 'edit'] }).notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.email] }),
    index('game_access_email_index').on(table.email),
    check('game_access_access_check', sql`${table.access} IN ('hide', 'play', 'edit')`),
  ],
);

export const gameAccessAudit = sqliteTable('game_access_audit', {
  id: text('id').primaryKey(),
  gameId: text('game_id')
    .notNull()
    .references(() => games.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  previousAccess: text('previous_access', { enum: ['hide', 'play', 'edit'] }),
  access: text('access', { enum: ['hide', 'play', 'edit'] }).notNull(),
  actorId: text('actor_id').notNull(),
  createdAt: text('created_at').notNull(),
});

export const gameEarlyAccess = sqliteTable(
  'game_early_access',
  {
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.userId] })],
);
