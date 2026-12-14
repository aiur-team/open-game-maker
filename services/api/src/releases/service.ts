import type { Build, ChangeNote, Release } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { fold, reduce, type VersionCounts } from '@ogm/design-log';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import type { BaseDocSource } from '../design/base-doc.js';
import { readChain, stableId } from '../design/store.js';
import { restrictedAssets } from '../games/listing.js';
import { scanBuild } from '../gameplay/paid-integrations.js';
import { paidApisDuringGameplay } from '../gameplay/policy.js';
import type { CommitClient } from './commit-client.js';
import { ReleaseError } from './errors.js';
import {
  affectedSaves,
  type Changelog,
  preparePublish,
  requireGameBranch,
  requireMainBuild,
  requireRollbackTarget,
} from './preview.js';
import { withPublishLock } from './publish-lock.js';
import type { RightsReason } from './rights.js';
import { reserveReleaseVersion } from './tag-reservations.js';
import {
  canAutomaticallyPublish,
  releaseCheck,
  releaseFailed,
  releaseSnapshotFailed,
  requireReleaseCheck,
  skipSupersededCandidates,
} from './release-check-store.js';
import { requireReleaseArtifact } from './artifact.js';

type BuildRow = typeof schema.builds.$inferSelect;
type ReleaseRow = typeof schema.releases.$inferSelect;
type SnapshotRow = typeof schema.overrideSnapshots.$inferSelect;
type PublishMode = 'automatic' | 'backfill';
type ReleasePolicy = Pick<typeof schema.games.$inferSelect, 'visibility' | 'repoVisibility'>;

const releasePolicyFields = {
  visibility: schema.games.visibility,
  repoVisibility: schema.games.repoVisibility,
};

export type ReleaseRuntime = {
  source: BaseDocSource;
  commit: CommitClient;
  checkRights: (artifactPath: string, visibility: 'public' | 'private') => Promise<RightsReason[]>;
  countSavesAboveSchema: (gameId: string, schemaVersion: number) => Promise<number | null>;
  deriveVersion: (counts: VersionCounts) => string;
  onBuildTested: (gameId: string, branchId: string, buildId: string) => Promise<void>;
  gamesOrigin: string;
  now: () => Date;
};

export { ReleaseError } from './errors.js';

export function buildResponse(row: BuildRow): Build {
  return {
    id: row.id,
    gameId: row.gameId,
    branchId: row.branchId,
    gitSha: row.gitSha,
    ...(row.jobId ? { jobId: row.jobId } : {}),
    sdkVersion: row.sdkVersion,
    saveSchemaVersion: row.saveSchemaVersion,
    ...(row.migratesFromSchema === null ? {} : { migratesFromSchema: row.migratesFromSchema }),
    achievementCatalogHash: row.achievementCatalogHash,
    status: row.status,
    artifact: row.artifact,
    createdAt: row.createdAt,
  };
}

// A release tag is the game's folder name plus the version: `<slug>/v<version>`. Rows written before slugs existed keep
// their game id, which is still a valid ref segment.
function releaseSlug(game: { slug: string | null; id: string }): string {
  return game.slug ?? game.id;
}

function releaseResponse(row: ReleaseRow): Release {
  return {
    id: row.id,
    gameId: row.gameId,
    seq: row.seq,
    version: row.version,
    buildId: row.buildId,
    snapshotId: row.snapshotId,
    gitTag: row.gitTag,
    kind: row.kind,
    ...(row.restoresReleaseId ? { restoresReleaseId: row.restoresReleaseId } : {}),
    ...(row.predecessorReleaseId ? { predecessorReleaseId: row.predecessorReleaseId } : {}),
    changelog: JSON.parse(row.changelogJson) as Changelog,
    publishedBy: row.publishedBy,
    publishedAt: row.publishedAt,
  };
}

function renderChangelog(changelog: Changelog): string {
  return `${changelog.summary}\n\n${changelog.items.map((item) => `- ${item.text}`).join('\n')}`.trim();
}

export function registerBuild(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  input: Omit<typeof schema.builds.$inferInsert, 'id' | 'gameId' | 'status' | 'artifact' | 'createdAt'> & {
    changeNotes?: ChangeNote[];
  },
): Build {
  requireGameBranch(deps, gameId, input.branchId);
  const createdAt = runtime.now().toISOString();
  const build: typeof schema.builds.$inferInsert = {
    id: stableId('build', runtime.now()),
    gameId,
    branchId: input.branchId,
    gitSha: input.gitSha,
    jobId: input.jobId,
    sdkVersion: input.sdkVersion,
    saveSchemaVersion: input.saveSchemaVersion,
    migratesFromSchema: input.migratesFromSchema,
    achievementCatalogHash: input.achievementCatalogHash,
    status: 'building',
    artifact: 'present',
    artifactPath: input.artifactPath,
    createdAt,
  };
  deps.db.transaction((tx) => {
    tx.insert(schema.builds).values(build).run();
    if (input.changeNotes?.length) {
      tx.insert(schema.changeNotes)
        .values(
          input.changeNotes.map((note) => ({
            id: stableId('note', runtime.now()),
            gameId,
            jobId: note.jobId ?? input.jobId,
            txId: note.txId,
            kind: note.kind,
            text: note.text,
            createdAt,
          })),
        )
        .run();
    }
  });
  return buildResponse(build as BuildRow);
}

export async function updateBuild(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  buildId: string,
  status: BuildRow['status'],
): Promise<Build> {
  const existing = deps.db.select().from(schema.builds).where(eq(schema.builds.id, buildId)).get();
  if (!existing) throw new ReleaseError('build_not_found', 404);
  deps.db.update(schema.builds).set({ status }).where(eq(schema.builds.id, buildId)).run();
  if (status === 'tested') {
    deps.sqlite
      .prepare("UPDATE branches SET latest_build_id = ? WHERE id = ? AND name = 'main' AND latest_build_id IS NULL")
      .run(buildId, existing.branchId);
    await runtime.onBuildTested(existing.gameId, existing.branchId, buildId);
  }
  return buildResponse({ ...existing, status });
}

async function releaseWorkingSet(deps: AppDeps, runtime: ReleaseRuntime, build: BuildRow) {
  const baseDoc = await runtime.source.load(build.gameId, build.id);
  const chain = readChain(deps.sqlite, build.branchId);
  const transactions = chain.flatMap(({ txs }) => txs).filter((tx) => tx.branchId === build.branchId);
  const workingSet = reduce({
    gameId: build.gameId,
    branchId: build.branchId,
    buildId: build.id,
    baseDoc,
    txs: transactions,
  });
  return { baseDoc, workingSet };
}

export async function releaseDesign(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  gameId: string,
  buildId: string,
  rev: number,
) {
  const { build } = requireMainBuild(deps, gameId, buildId);
  const { baseDoc, workingSet } = await releaseWorkingSet(deps, runtime, build);
  if (workingSet.headRev !== rev) throw new ReleaseError('design_superseded', 409);
  return { doc: fold(baseDoc, workingSet).doc, designRev: rev };
}

async function prepareSnapshot(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  build: BuildRow,
  gated: boolean,
): Promise<SnapshotRow> {
  const { baseDoc, workingSet } = await releaseWorkingSet(deps, runtime, build);
  if (gated) requireReleaseCheck(deps, build.id, workingSet.headRev);
  const folded = fold(baseDoc, workingSet);
  if (releaseSnapshotFailed(deps, build.id, folded.sha256)) throw new ReleaseError('release_check_failed', 409);
  const sameContent = and(
    eq(schema.overrideSnapshots.gameId, build.gameId),
    eq(schema.overrideSnapshots.buildId, build.id),
    eq(schema.overrideSnapshots.sha256, folded.sha256),
  );
  const prior = deps.db
    .select({ foldSha: schema.overrideSnapshots.foldSha, sha256: schema.overrideSnapshots.sha256 })
    .from(schema.overrideSnapshots)
    .where(
      and(
        eq(schema.overrideSnapshots.gameId, build.gameId),
        eq(schema.overrideSnapshots.branchId, build.branchId),
        eq(schema.overrideSnapshots.buildId, build.id),
        lt(schema.overrideSnapshots.headRev, workingSet.headRev),
        isNotNull(schema.overrideSnapshots.foldSha),
      ),
    )
    .orderBy(desc(schema.overrideSnapshots.headRev))
    .get();
  let snapshot = deps.db
    .select()
    .from(schema.overrideSnapshots)
    .where(and(sameContent, eq(schema.overrideSnapshots.headRev, workingSet.headRev)))
    .get();
  if (!snapshot) {
    /* Same effective design at a later revision: a new snapshot (so the changelog boundary advances) reusing the fold. */
    const sibling = deps.db
      .select({ foldSha: schema.overrideSnapshots.foldSha })
      .from(schema.overrideSnapshots)
      .where(and(sameContent, isNotNull(schema.overrideSnapshots.foldSha)))
      .get();
    snapshot = {
      id: stableId('snap', runtime.now()),
      gameId: build.gameId,
      branchId: build.branchId,
      buildId: build.id,
      headRev: workingSet.headRev,
      sha256: folded.sha256,
      entriesJson: JSON.stringify(
        Object.values(workingSet.entries).sort((left, right) => left.key.localeCompare(right.key)),
      ),
      entityOpsJson: JSON.stringify(
        Object.values(workingSet.entityOps).sort((left, right) => left.entityId.localeCompare(right.entityId)),
      ),
      foldSha: prior?.sha256 === folded.sha256 ? prior.foldSha : prior ? null : (sibling?.foldSha ?? null),
      createdAt: runtime.now().toISOString(),
    };
    deps.db.insert(schema.overrideSnapshots).values(snapshot).run();
  }
  const empty = Object.keys(workingSet.entries).length === 0 && Object.keys(workingSet.entityOps).length === 0;
  // A reset after a prior fold must also restore the game source.
  const needsReset = empty && prior?.foldSha != null && prior.foldSha !== build.gitSha;
  if (snapshot.foldSha) return snapshot;
  if (empty && !needsReset) {
    deps.db
      .update(schema.overrideSnapshots)
      .set({ foldSha: build.gitSha })
      .where(eq(schema.overrideSnapshots.id, snapshot.id))
      .run();
    return { ...snapshot, foldSha: build.gitSha };
  }
  const result = await runtime.commit.execute({
    kind: 'fold_design',
    gameId: build.gameId,
    base: prior?.foldSha ?? build.gitSha,
    files: folded.files,
  });
  if (!result.ok) throw new ReleaseError('gate_refused', 403, { verdict: result.verdict });
  deps.db
    .update(schema.overrideSnapshots)
    .set({ foldSha: result.sha })
    .where(eq(schema.overrideSnapshots.id, snapshot.id))
    .run();
  return { ...snapshot, foldSha: result.sha };
}

function appendRelease(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: {
    gameId: string;
    expected: string | null;
    version: string;
    buildId: string;
    snapshotId: string;
    kind: 'publish' | 'rollback';
    restoresReleaseId?: string;
    changelog: Changelog;
    actor: string;
    noteIds?: string[];
    // The game's folder name under games/, so tags read `<slug>/v<version>` and never collide across games.
    slug: string;
    policy?: ReleasePolicy;
    paidApisAtValidation?: boolean;
    requireListed?: boolean;
    mode?: PublishMode;
    designRev?: number;
    activeJobId?: string;
  },
): ReleaseRow {
  return deps.sqlite
    .transaction(() => {
      const current = deps.sqlite
        .prepare<
          [string],
          ReleasePolicy & {
            id: string;
            publishedReleaseId: string | null;
            release_state: string;
            delisted_at: string | null;
          }
        >(
          `SELECT id, published_release_id AS publishedReleaseId, visibility, repo_visibility AS repoVisibility,
                  release_state, delisted_at FROM games WHERE id = ?`,
        )
        .get(input.gameId);
      if (!current || current.publishedReleaseId !== input.expected) throw new ReleaseError('pointer_moved', 409);
      if (input.requireListed && current.visibility !== 'listed') throw new ReleaseError('game_unpublished', 409);
      if (
        (input.mode && current.delisted_at !== null) ||
        (input.mode === 'automatic' && !canAutomaticallyPublish(deps, current))
      )
        throw new ReleaseError('game_unpublished', 409);
      requireSameReleasePolicy(input.policy, current);
      requireSamePaidReleasePolicy(deps, input.paidApisAtValidation);
      if (input.requireListed || input.mode || input.designRev !== undefined) {
        const branch = deps.sqlite
          .prepare<[string], { latest_build_id: string | null; head_rev: number }>(
            "SELECT latest_build_id, head_rev FROM branches WHERE game_id = ? AND name = 'main'",
          )
          .get(input.gameId);
        if ((input.requireListed || input.mode) && branch?.latest_build_id !== input.buildId)
          throw new ReleaseError('build_superseded', 409);
        if (input.designRev !== undefined && branch?.head_rev !== input.designRev)
          throw new ReleaseError('design_superseded', 409);
      }
      if (input.activeJobId) requireReleaseJob(deps, input.gameId, input.activeJobId, false);
      const seq =
        (deps.sqlite
          .prepare<[string], { seq: number | null }>('SELECT MAX(seq) AS seq FROM releases WHERE game_id = ?')
          .get(input.gameId)?.seq ?? 0) + 1;
      const build = deps.sqlite
        .prepare<[string, string], Pick<BuildRow, 'artifact' | 'status' | 'jobId'>>(
          'SELECT artifact, status, job_id AS jobId FROM builds WHERE id = ? AND game_id = ?',
        )
        .get(input.buildId, input.gameId);
      if (build?.artifact !== 'present') throw new ReleaseError('artifact_missing', 409);
      if (build.status !== 'tested') throw new ReleaseError('not_tested', 409);
      if (input.mode === 'automatic' && build.jobId) requireReleaseJob(deps, input.gameId, build.jobId, true);
      requireReleaseCheck(deps, input.buildId, input.mode === 'backfill' ? undefined : input.designRev);
      const snapshot = deps.sqlite
        .prepare<[string], { sha256: string }>('SELECT sha256 FROM override_snapshots WHERE id = ?')
        .get(input.snapshotId);
      if (
        (input.restoresReleaseId && releaseFailed(deps, input.restoresReleaseId)) ||
        (snapshot && releaseSnapshotFailed(deps, input.buildId, snapshot.sha256))
      )
        throw new ReleaseError('release_check_failed', 409);
      const row: ReleaseRow = {
        id: stableId('rel', runtime.now()),
        gameId: input.gameId,
        seq,
        version: input.version,
        buildId: input.buildId,
        snapshotId: input.snapshotId,
        gitTag: `${input.slug}/v${input.version}`,
        kind: input.kind,
        restoresReleaseId: input.restoresReleaseId ?? null,
        predecessorReleaseId: input.expected,
        changelogJson: JSON.stringify(input.changelog),
        publishedBy: input.actor,
        publishedAt: runtime.now().toISOString(),
      };
      deps.db.insert(schema.releases).values(row).run();
      if (current.release_state === 'released' && input.mode !== 'backfill')
        deps.db
          .insert(schema.gameHealthReleaseEvents)
          .values({
            gameId: row.gameId,
            gameSlug: input.slug,
            releaseId: row.id,
            buildId: row.buildId,
            createdAt: row.publishedAt,
          })
          .run();
      const moved = deps.sqlite
        .prepare('UPDATE games SET published_release_id = ? WHERE id = ? AND published_release_id IS ?')
        .run(row.id, input.gameId, input.expected);
      if (moved.changes === 0) throw new ReleaseError('pointer_moved', 409);
      if (input.kind === 'publish' && input.noteIds?.length) {
        deps.db
          .update(schema.changeNotes)
          .set({ releaseId: row.id })
          .where(
            and(
              eq(schema.changeNotes.gameId, input.gameId),
              inArray(schema.changeNotes.id, input.noteIds),
              isNull(schema.changeNotes.releaseId),
            ),
          )
          .run();
      }
      return row;
    })
    .immediate();
}

// A release is what players run: it holds no provider credential, and names no paid provider while paid APIs during
// gameplay are off (a build ingested while they were on is refused once they are off). A listed game's release holds
// no asset whose pack forbids redistribution unless the lock keeps it sign-in only (#2141, #2217).
async function requireGameplayCompliant(
  deps: AppDeps,
  artifactPath: string,
  listed: boolean,
  paidApisAllowed?: boolean,
): Promise<void> {
  const integrations = await scanBuild(artifactPath);
  if (integrations.credentials.length > 0) throw new ReleaseError('provider_credential', 422);
  if (integrations.paid.length > 0 && !(paidApisAllowed ?? paidApisDuringGameplay(deps.db)))
    throw new ReleaseError('paid_integration', 422);
  const restricted = listed ? restrictedAssets(artifactPath) : [];
  if (restricted.length > 0) {
    const rights = restricted.map((id) => ({
      code: 'rights' as const,
      detail: `${id}: rights prohibit redistribution`,
    }));
    throw new ReleaseError('rights', 422, { rights });
  }
}

export async function requireReleasePolicy(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  artifactPath: string,
  game: ReleasePolicy,
  paidApisAllowed?: boolean,
): Promise<void> {
  await requireGameplayCompliant(deps, artifactPath, game.visibility === 'listed', paidApisAllowed);
  const rights = await runtime.checkRights(artifactPath, game.repoVisibility);
  if (rights.length) throw new ReleaseError('rights', 422, { rights });
}

function requireSameReleasePolicy(checked: ReleasePolicy | undefined, current: ReleasePolicy): void {
  if (checked && (checked.visibility !== current.visibility || checked.repoVisibility !== current.repoVisibility))
    throw new ReleaseError('release_policy_changed', 409);
}

export function requireSamePaidReleasePolicy(deps: AppDeps, checked: boolean | undefined): void {
  if (checked !== undefined && checked !== paidApisDuringGameplay(deps.db))
    throw new ReleaseError('release_policy_changed', 409);
}

function requireReleaseJob(deps: AppDeps, gameId: string, jobId: string, allowDone: boolean): void {
  const job = deps.sqlite
    .prepare<[string, string], { state: string }>('SELECT state FROM jobs WHERE id = ? AND game_id = ?')
    .get(jobId, gameId);
  if (!job || job.state === 'failed' || job.state === 'cancelled' || (!allowDone && job.state === 'done'))
    throw new ReleaseError('job_not_active', 409);
}

export async function publish(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: {
    gameId: string;
    buildId: string;
    actor: string;
    changelog?: Changelog;
    requireListed?: boolean;
    mode?: PublishMode;
    expectedReleaseId?: string | null;
    activeJobId?: string;
  },
): Promise<Release> {
  const { build, game } = requireMainBuild(deps, input.gameId, input.buildId);
  const expected = input.expectedReleaseId === undefined ? game.publishedReleaseId : input.expectedReleaseId;
  if (game.publishedReleaseId !== expected) throw new ReleaseError('pointer_moved', 409);
  if (input.requireListed && game.visibility !== 'listed') throw new ReleaseError('game_unpublished', 409);
  if ((input.mode && game.delistedAt !== null) || (input.mode === 'automatic' && !canAutomaticallyPublish(deps, game)))
    throw new ReleaseError('game_unpublished', 409);
  const branch = requireGameBranch(deps, input.gameId, build.branchId);
  const gated = input.mode !== 'backfill' && deps.config.gameReleaseCheck;
  // An explicit publish can request a fresh check for an older build even if its automatic check was pending.
  if (gated && !input.mode && !input.requireListed && branch.latestBuildId !== build.id)
    skipSupersededCandidates(deps, branch.id, build.id);
  requireReleaseCheck(deps, build.id, gated ? branch.headRev : undefined);
  if ((input.requireListed || input.mode) && branch.latestBuildId !== build.id)
    throw new ReleaseError('build_superseded', 409);
  if (input.mode === 'automatic' && build.jobId) requireReleaseJob(deps, input.gameId, build.jobId, true);
  await requireReleaseArtifact(deps, build);
  const paidApisAtValidation = input.mode ? paidApisDuringGameplay(deps.db) : undefined;
  try {
    await requireReleasePolicy(deps, runtime, build.artifactPath, game, paidApisAtValidation);
  } catch (error) {
    requireSamePaidReleasePolicy(deps, paidApisAtValidation);
    if (input.mode) {
      const current = deps.db.select(releasePolicyFields).from(schema.games).where(eq(schema.games.id, game.id)).get();
      if (!current) throw new ReleaseError('game_unpublished', 409);
      requireSameReleasePolicy(game, current);
    }
    throw error;
  }
  return withPublishLock(deps, input.gameId, async () => {
    const current = deps.db
      .select({
        publishedReleaseId: schema.games.publishedReleaseId,
        ...releasePolicyFields,
      })
      .from(schema.games)
      .where(eq(schema.games.id, input.gameId))
      .get();
    if (!current || current.publishedReleaseId !== expected) throw new ReleaseError('pointer_moved', 409);
    if (input.mode) requireSameReleasePolicy(game, current);
    requireSamePaidReleasePolicy(deps, paidApisAtValidation);
    const snapshot = await prepareSnapshot(deps, runtime, build, gated === true);
    const { prepared } = await preparePublish(deps, runtime, input.gameId, input.changelog);
    const version = reserveReleaseVersion(deps, runtime, input.gameId);
    const result = await runtime.commit.execute({
      kind: 'release',
      gameId: input.gameId,
      sha: snapshot.foldSha!,
      semver: version,
      changelog: renderChangelog(prepared.changelog),
    });
    if (!result.ok) throw new ReleaseError('gate_refused', 403, { verdict: result.verdict });
    return releaseResponse(
      appendRelease(deps, runtime, {
        gameId: input.gameId,
        expected,
        version,
        buildId: build.id,
        snapshotId: snapshot.id,
        kind: 'publish',
        changelog: prepared.changelog,
        noteIds: prepared.noteIds,
        actor: input.actor,
        slug: releaseSlug(game),
        ...(input.requireListed ? { requireListed: true } : {}),
        ...(input.mode ? { mode: input.mode, policy: game } : {}),
        ...(paidApisAtValidation !== undefined ? { paidApisAtValidation } : {}),
        ...(gated || input.mode === 'backfill' ? { designRev: snapshot.headRev } : {}),
        ...(input.activeJobId ? { activeJobId: input.activeJobId } : {}),
      }),
    );
  });
}

export async function rollback(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; releaseId: string; actor: string },
): Promise<Release & { affectedSaves: number | null }> {
  const { game, target, snapshot, build } = requireRollbackTarget(deps, input.gameId, input.releaseId);
  const rejectFailedTarget = () => {
    requireReleaseCheck(deps, build.id);
    if (releaseFailed(deps, target.id) || releaseSnapshotFailed(deps, build.id, snapshot.sha256))
      throw new ReleaseError('release_check_failed', 409);
  };
  rejectFailedTarget();
  if (build.status !== 'tested') throw new ReleaseError('not_tested', 409);
  /* Paid APIs may have been turned off, and the repo may have gone public, since the restored release was checked. */
  await requireReleasePolicy(deps, runtime, build.artifactPath, game);
  const foldSha = snapshot.foldSha;
  const expected = game.publishedReleaseId;
  return withPublishLock(deps, input.gameId, async () => {
    const current = deps.db
      .select({ publishedReleaseId: schema.games.publishedReleaseId })
      .from(schema.games)
      .where(eq(schema.games.id, input.gameId))
      .get();
    if (!current || current.publishedReleaseId !== expected) throw new ReleaseError('pointer_moved', 409);
    rejectFailedTarget();

    const saves = await affectedSaves(runtime, input.gameId, build);
    const changelog = { summary: `Restores ${target.version}`, items: [] };
    /* Restoring rewrites only this game's folder on main; the tag then points at the commit that did it. */
    const restored = await runtime.commit.execute({
      kind: 'restore_game',
      gameId: input.gameId,
      sha: foldSha,
    });
    if (!restored.ok) throw new ReleaseError('gate_refused', 403, { verdict: restored.verdict });
    const version = reserveReleaseVersion(deps, runtime, input.gameId);
    const result = await runtime.commit.execute({
      kind: 'release',
      gameId: input.gameId,
      sha: restored.sha,
      semver: version,
      changelog: changelog.summary,
    });
    if (!result.ok) throw new ReleaseError('gate_refused', 403, { verdict: result.verdict });
    const row = appendRelease(deps, runtime, {
      gameId: input.gameId,
      expected,
      version,
      buildId: target.buildId,
      snapshotId: target.snapshotId,
      kind: 'rollback',
      restoresReleaseId: target.id,
      changelog,
      actor: input.actor,
      slug: releaseSlug(game),
    });
    return {
      ...releaseResponse(row),
      affectedSaves: saves,
    };
  });
}

export function listReleases(deps: AppDeps, gameId: string): Release[] {
  return deps.db
    .select()
    .from(schema.releases)
    .where(eq(schema.releases.gameId, gameId))
    .orderBy(schema.releases.seq)
    .all()
    .map(releaseResponse);
}

export function published(deps: AppDeps, gameId: string) {
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, gameId)).get();
  if (!game?.publishedReleaseId) throw new ReleaseError('not_published', 404);
  const release = deps.db.select().from(schema.releases).where(eq(schema.releases.id, game.publishedReleaseId)).get();
  if (!release || releaseCheck(deps, release.buildId) === 'failed' || releaseFailed(deps, release.id))
    throw new ReleaseError('not_published', 404);
  return releaseResponse(release);
}

export function addChangeNote(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; jobId: string; kind: ChangeNote['kind']; text: string },
): ChangeNote {
  const note = { id: stableId('note', runtime.now()), ...input, createdAt: runtime.now().toISOString() };
  deps.db.insert(schema.changeNotes).values(note).run();
  return { jobId: input.jobId, kind: input.kind, text: input.text };
}

export function getBuild(deps: AppDeps, gameId: string, buildId: string): Build | undefined {
  const row = deps.db
    .select()
    .from(schema.builds)
    .where(and(eq(schema.builds.gameId, gameId), eq(schema.builds.id, buildId)))
    .get();
  return row ? buildResponse(row) : undefined;
}

export function listBuilds(deps: AppDeps, gameId: string): Build[] {
  return deps.db
    .select()
    .from(schema.builds)
    .where(eq(schema.builds.gameId, gameId))
    .orderBy(asc(schema.builds.createdAt), asc(schema.builds.id))
    .all()
    .map(buildResponse);
}
