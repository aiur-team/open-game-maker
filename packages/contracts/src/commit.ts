import { z } from 'zod';
import { AssetDecision, AssetDecisions } from './asset-decisions.js';
import {
  AssetAllowlist,
  AssetAllowlistEntry,
  AssetDislike,
  AssetDislikes,
  AssetPackRules,
} from './assets-allowlist.js';
import { AssetScope } from './asset-scope.js';
import { EditorSaveFile, EditorSavePath } from './editor-saves.js';
import { OfferContents, OfferedSave, OfferTake, SavedClash } from './offer-contents.js';
import { lockEntrySchema, SLOT_ASSET_LIMIT } from './assets.js';
import { MainMovedSchema, SubmitChangeOp } from './source-change.js';

const Visibility = z.enum(['public', 'private']);
const Identifier = z.string().min(1);
const Sha = z.string().min(1);
const OffersTaken = z.array(Sha).max(20);
const VersionRef = z.string().regex(/^branch\/[A-Za-z0-9_-]{1,64}$/u);
const OfferRef = z.string().regex(/^offer\/[A-Za-z0-9_-]{1,64}$/u);
// A game's folder name under `games/`: the shareable URL slug, so it stays a plain path segment (#513).
const Slug = z
  .string()
  .min(1)
  .max(48)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, 'slug is lowercase words joined by single hyphens');

// One instance keeps every game in one implementation repository: `games/<slug>/` per game, `packages/<name>/` for
// components that instance's games share.
export const GAMES_ROOT = 'games';
export const PACKAGES_ROOT = 'packages';

export function gameFolder(slug: string): string {
  return `${GAMES_ROOT}/${slug}`;
}

// A standalone game (an imported fork, say) owns its whole repository: its registry path is `''`, the repository root.
// A `null` path still means no source is registered, so readers test `== null`, never falsiness.
export const ROOT_GAME_PATH = '';

// A path inside a game's source, joined so the root game gets `rel` and a folder game `<folder>/rel`.
export function gameSourcePath(gamePath: string, rel: string): string {
  return gamePath === ROOT_GAME_PATH ? rel : `${gamePath}/${rel}`;
}

// The prefix every path a game owns starts with: `''` for a root game, `<folder>/` otherwise.
export function gameSourcePrefix(gamePath: string): string {
  return gamePath === ROOT_GAME_PATH ? '' : `${gamePath.replace(/\/+$/u, '')}/`;
}

const BoundaryReason = z
  .object({
    code: z.enum(['path', 'size', 'secret', 'pii', 'rights', 'denylist']),
    path: z.string().optional(),
    detail: z.string().min(1),
  })
  .strict();

export const BoundaryVerdict = z
  .object({
    allowed: z.boolean(),
    reasons: z.array(BoundaryReason),
  })
  .strict();

export type BoundaryVerdict = z.infer<typeof BoundaryVerdict>;

/*
 * One instance keeps its games in one implementation repository: `games/<slug>/` per game, `packages/<name>/` for
 * components that instance's games share. `create_game` writes the folder on a branch, opens a pull request and merges
 * it as the bot; with `ownRepository` it makes the game a private repository of its own instead (#4708). Every other
 * operation addresses a game by its registry id and the commit service resolves its folder from the API.
 */
export const CommitOp = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('update_asset_allowlist'),
      gameId: Identifier,
      additions: z.array(AssetAllowlistEntry).max(100),
      removals: z.array(Identifier).max(100),
      packAdditions: z.array(AssetAllowlistEntry).max(100).optional(),
      packRemovals: z.array(Identifier).max(100).optional(),
      exclusions: z.array(Identifier).max(100).optional(),
      restore: z.array(Identifier).max(100).optional(),
      includePackRules: z.boolean().optional(),
      dislikes: z.array(AssetDislike).max(100).optional(),
      includeDislikes: z.boolean().optional(),
      decisions: z.array(AssetDecision).max(100).optional(),
      includeDecisions: z.boolean().optional(),
      preserveUnchangedDecisions: z.boolean().optional(),
      /** Replaces the game's `assets.scope.json` (#2382). */
      scope: AssetScope.optional(),
      includeScope: z.boolean().optional(),
      /** Reads the choices as they were at this commit of the game. It can't be changed there. */
      at: Sha.optional(),
    })
    .strict(),
  // Writes and deletes scenes, their settings, presets and fights as the editor holds them now.
  z
    .object({
      kind: z.literal('save_editor_files'),
      gameId: Identifier,
      files: z.array(EditorSaveFile),
      removed: z.array(EditorSavePath),
      // Nobody but the game's makers has this yet: refused while everyone can read the repository.
      unreleased: z.literal(true).optional(),
    })
    .strict(),
  // Makes a version's branch hold this design. The branch is made with the first design that differs from `from`.
  z
    .object({
      kind: z.literal('save_version'),
      gameId: Identifier,
      branch: VersionRef,
      // The commit the version's build is from. One that the branch lacks is merged into it.
      from: Sha,
      // The commit this service last put there. Anything else on the branch came from outside and stays.
      head: Sha.optional(),
      design: z.string(),
      // Like in `save_editor_files`.
      unreleased: z.literal(true).optional(),
      // Where the versions stand whose changes went into this one.
      merged: z.array(Sha).max(50).optional(),
      // The offer that was taken into it. The repository has had its commit since `compare_offer`.
      taken: OfferTake.optional(),
    })
    .strict(),
  /*
   * Keeps what a copy offers as one commit on a branch of the copy, and brings only that commit into the original's
   * repository. Both need a repository of their own with a shared history. The original's `main` is never touched.
   */
  z
    .object({
      kind: z.literal('bring_offer'),
      // The original.
      gameId: Identifier,
      copyId: Identifier,
      offer: OfferRef,
      // Where the offered version stands; without one it is what is in Main.
      from: Sha.optional(),
      // The design as it is offered.
      design: z.string(),
      // An offer of the same version that still waits: its commit is answered when it holds the same.
      waiting: Sha.optional(),
      // Offers of this copy that the original took, the newest first: this one goes on from there.
      taken: OffersTaken.optional(),
      // What this copy took over from the original, as commits of the copy, the newest first.
      takeovers: OffersTaken.optional(),
      // Like in `save_editor_files`, of the copy's repository.
      unreleased: z.literal(true).optional(),
    })
    .strict(),
  // Says what a `bring_offer` would bring, and writes nothing.
  z
    .object({
      kind: z.literal('read_offer'),
      gameId: Identifier,
      copyId: Identifier,
      from: Sha.optional(),
      design: z.string(),
      taken: OffersTaken.optional(),
      // What this copy took over from the original, as commits of the copy, the newest first.
      takeovers: OffersTaken.optional(),
    })
    .strict(),
  /*
   * The other direction (#4996): keeps what the original released since as one commit in the copy's repository, on top of
   * the last commit that both have. `compare_offer` and what follows then take it like an offer. The copy's `main` and
   * the original's repository are never touched.
   */
  z
    .object({
      kind: z.literal('take_over'),
      // The copy.
      gameId: Identifier,
      originalId: Identifier,
      // The commit of the original's release.
      sha: Sha,
      // Without it, this only says what would come.
      offer: OfferRef.optional(),
      // Like in `bring_offer`.
      taken: OffersTaken.optional(),
      takeovers: OffersTaken.optional(),
    })
    .strict(),
  // Says what taking the offer into the commit `from` meets, and refuses what the original may not hold. Changes no branch.
  z
    .object({
      kind: z.literal('compare_offer'),
      gameId: Identifier,
      copyId: Identifier,
      offer: OfferRef,
      sha: Sha,
      // The files that its owner was shown, as `contents` names them.
      digest: z.string().regex(/^[0-9a-f]{64}$/u),
      from: Sha,
    })
    .strict(),
  /*
   * Merges a taken offer into `main`, with its assets and code: `sha` is the version that took it, or the offer itself.
   * The design stays as it is there, because a release writes it. Scenes, presets and fights that both changed stay too:
   * the studio commits what its owner chose. With `check` it only tells what it would meet.
   */
  z
    .object({
      kind: z.literal('land_offer'),
      gameId: Identifier,
      sha: Sha,
      // The commit is the offer itself, not a version that took it: a public original may have no commit of the version.
      offer: z.literal(true).optional(),
      check: z.literal(true).optional(),
      // The assets and files of code that both changed and that its owner took from the offer. Any other stays as in Main.
      take: z.array(z.strictObject({ id: z.string(), seen: z.string() })).optional(),
    })
    .strict(),
  // Takes an offer out of both repositories again.
  z.object({ kind: z.literal('drop_offer'), gameId: Identifier, copyId: Identifier, offer: OfferRef }).strict(),
  /*
   * Adds library lock entries, and their CREDITS.md lines, for catalogue assets the editor picker set (#2341). The
   * service refuses any id the game's allowlist does not hold and any entry whose rights are not clean.
   */
  z
    .object({
      kind: z.literal('lock_slot_assets'),
      gameId: Identifier,
      entries: z.array(lockEntrySchema).min(1).max(SLOT_ASSET_LIMIT),
    })
    .strict(),
  z
    .object({
      kind: z.literal('create_game'),
      gameId: Identifier,
      slug: Slug,
      templateRef: Identifier,
      visibility: Visibility,
      // A fork copies another game's files instead of rendering the template. A game that needs a repository of its own
      // gets one, named in the result (#4714). `copyAllowed` says that the terms recorded on the original allow a copy:
      // without it the service refuses a game made elsewhere.
      from: z
        .object({ gameId: Identifier, sha: Sha, copyAllowed: z.literal(true).optional() })
        .strict()
        .optional(),
      // The game starts as a copy of this public GitHub repository, with its history, in a private repository of its own.
      importFrom: z
        .string()
        .regex(/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/u)
        .optional(),
      // The game gets a private repository of its own, named in the result, instead of a folder.
      ownRepository: z.literal(true).optional(),
    })
    .strict(),
  // Archives or reopens the repository `create_game` made for a game. Any other repository stays as it is.
  z.object({ kind: z.literal('archive_game_repository'), gameId: Identifier, archived: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('fold_design'),
      gameId: Identifier,
      base: Sha,
      files: z.array(
        z
          .object({
            path: z.string().min(1),
            content: z.string(),
          })
          .strict(),
      ),
      // Where the versions stand whose changes are in it, so that git knows them as merged.
      merged: z.array(Sha).max(50).optional(),
      // The executor-approved promotion path: only a promotion may also write `packages/`.
      promotion: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('release'),
      gameId: Identifier,
      sha: Sha,
      semver: Identifier,
      changelog: z.string(),
      // The API derives this from the instance's audience after checking the release artifact.
      privateInstance: z.literal(true).optional(),
      // The build was published with the host's file grants and its game is still private (#3660).
      hostFileGrants: z.literal(true).optional(),
    })
    .strict(),
  // Restores one game's folder from an earlier commit and leaves every other folder untouched.
  z
    .object({
      kind: z.literal('restore_game'),
      gameId: Identifier,
      sha: Sha,
      privateInstance: z.literal(true).optional(),
      hostFileGrants: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('merge'),
      gameId: Identifier,
      prNumber: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('set_visibility'),
      gameId: Identifier,
      visibility: Visibility,
    })
    .strict(),
  z
    .object({
      kind: z.literal('file_issue'),
      title: z.string().min(1),
      body: z.string(),
      labels: z.array(z.string().min(1)),
      // Present when the report is about one game: the issue lands in the instance repo with a `game:<slug>` label.
      gameId: Identifier.optional(),
      idempotencyKey: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,100}$/)
        .optional(),
      reconcile: z.boolean().optional(),
      // An automated repair issue keeps one idempotency key across repeated failures of a game.
      updateExisting: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('create_branch'),
      gameId: Identifier,
      branch: Identifier,
      sha: Sha,
    })
    .strict(),
  SubmitChangeOp,
]);

export type CommitOp = z.infer<typeof CommitOp>;

/** Something in an old commit of a game that a copy may not get. `path` and `sha256` are empty for the commit itself. */
export const PastFinding = z
  .object({
    path: z.string(),
    commit: Sha,
    sha256: z.string(),
    what: z.enum(['key', 'random', 'asset', 'personal', 'excluded', 'author']),
  })
  .strict();
export type PastFinding = z.infer<typeof PastFinding>;

/** Why a copy starts from one commit instead of the original's history. It never says what a file holds. */
export const PastLeft = z
  .object({ why: z.enum(['found', 'readers', 'unchecked']), found: z.array(PastFinding).max(100) })
  .strict();
export type PastLeft = z.infer<typeof PastLeft>;

export const CommitResult = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      sha: z.string().min(1),
      allowlist: AssetAllowlist.optional(),
      packRules: AssetPackRules.optional(),
      dislikes: AssetDislikes.optional(),
      decisions: AssetDecisions.optional(),
      scope: AssetScope.optional(),
      // The pull request and the ticket of a `submit_change`.
      change: z.number().int().positive().optional(),
      ticket: z.number().int().positive().optional(),
      // The repository a `create_game` made for the game, when it did not add a folder.
      repository: z
        .object({ owner: z.string().min(1), name: z.string().min(1) })
        .strict()
        .optional(),
      // Set for a copy that starts without the original's history.
      pastLeft: PastLeft.optional(),
      // What the original of a copy had saved in its editor at the copied commit, named like in `save_editor_files`.
      saves: z.array(EditorSaveFile).optional(),
      // Set for a `bring_offer` that stays with the copy until it is taken: everyone can read the original's repository.
      stays: z.literal(true).optional(),
      // What is in the offer of a `bring_offer` or a `read_offer`, or what a `take_over` brings.
      contents: OfferContents.optional(),
      // What a `compare_offer` met: the design of the last commit that both have, the `others` that count as much where an
      // offer and a takeover crossed, the copy's `own` from before it offered anything, and what its owner has to choose.
      comparison: z
        .object({
          design: z.string(),
          others: z.array(z.string()).optional(),
          own: z.array(z.string()).optional(),
          saved: z.array(SavedClash),
        })
        .strict()
        .optional(),
      // What a `land_offer` with `check` would bring into Main, which of it changed there too, and whether it takes a build.
      // Without `check`: the assets that both changed and that stayed as they are in Main.
      landing: z
        .object({ saved: z.array(SavedClash), saves: z.array(OfferedSave), rebuild: z.boolean() })
        .strict()
        .optional(),
    })
    .strict(),
  // `outside` says that a `save_version` was refused because somebody else pushed to the version's branch.
  // `unrelated` says that a `bring_offer` was refused because the repositories share no history.
  // `clashes` names the files of code that a `compare_offer` or `land_offer` could not join.
  // `original` says that an import was refused for what its original on GitHub is, and nobody here can mend that.
  // `moved` says that a `submit_change` was refused only because the game on main is no longer the one it was made on.
  z
    .object({
      ok: z.literal(false),
      verdict: BoundaryVerdict,
      moved: MainMovedSchema.optional(),
      outside: z.literal(true).optional(),
      unrelated: z.literal(true).optional(),
      original: z.literal(true).optional(),
      clashes: z.array(z.string()).optional(),
    })
    .strict(),
]);

export type CommitResult = z.infer<typeof CommitResult>;

export const schemas = {
  'commit.v1': CommitOp,
} satisfies Record<'commit.v1', z.ZodType>;
