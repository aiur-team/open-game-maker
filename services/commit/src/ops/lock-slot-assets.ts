import {
  ASSETS_SCHEMA_MINOR,
  AssetAllowlist,
  AssetsLockSchema,
  compareLockAssetIds,
  gameSourcePath,
  SLOT_MUSIC_BUDGET,
  SLOT_MUSIC_PHASE,
  type AssetsLock,
  type LockEntry,
} from '@ogm/contracts';
import { codeCreditsSchema, renderCredits } from '@ogm/contracts/credits';
import { createLibraryInventory, parseLibraryInventory, uncoveredPacks } from '@ogm/asset-cards';
import { derivativeSourceIds } from '@ogm/game-repo-template';

import { mainHead } from '../boundary/inputs.js';
import { inventoryPath, readInventory } from '../boundary/inventory-input.js';
import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { BoundaryVerdict, CommitResult, GameRepository, GitHubRequest } from '../types.js';
import type { OperationContext } from './context.js';
import { createCommit, createTreeFromFiles } from './git-data.js';
import { metadataFolder } from './metadata-folder.js';
import type { ExtractCommitOp } from './operation-types.js';

type Reason = BoundaryVerdict['reasons'][number];

async function readText(
  request: GitHubRequest,
  repository: GameRepository,
  path: string,
  ref: string,
): Promise<string | null> {
  try {
    const result = await request<{ content: string; encoding: string }>('GET /repos/{owner}/{repo}/contents/{path}', {
      owner: repository.owner,
      repo: repository.name,
      path,
      ref,
    });
    if (result.data.encoding !== 'base64') throw new Error(`${path} is not base64 encoded`);
    return Buffer.from(result.data.content, 'base64').toString('utf8');
  } catch (error) {
    if (error instanceof GitHubRequestError && error.status === 404) return null;
    throw error;
  }
}

/*
 * Clean rights for a library reference a build may ship, as `gm check assets --publish` and the boundary rights rule
 * read them. The op writes JSON only, so an entry must reference library bytes: never repo or blob bytes.
 */
function rightsReasons(entry: LockEntry, lock: AssetsLock, repository: GameRepository, path: string): Reason[] {
  const reason = (detail: string): Reason => ({ code: 'rights', path, detail: `${entry.id}: ${detail}` });
  const reasons: Reason[] = [];
  if (entry.source !== 'library') reasons.push(reason('only library references can be locked from the editor'));
  if (entry.credit === undefined) reasons.push(reason('lock entry has no credit metadata'));
  if (!entry.rights.uses.includes('in-game')) reasons.push(reason('rights do not allow in-game use'));
  const privateGame = lock.audience !== 'public' && repository.visibility === 'private';
  if (entry.rights.redistribution === 'none' && !privateGame) {
    reasons.push(reason('rights prohibit redistribution outside a private game'));
  }
  if (repository.visibility === 'public' && entry.rights.audience === 'private') {
    reasons.push(reason('private-audience asset cannot enter a public repository'));
  }
  return reasons;
}

/*
 * A picked song streams in its own lazy group, and the build fails a song over 1.5 MiB on mobile unless the game tracks
 * a budget for that group (#2341). Returns the game manifest with {@link SLOT_MUSIC_BUDGET} recorded for that group when
 * it has none of its own and no `music` budget it falls back to, or null when the game already tracks one.
 */
function withSlotMusicBudget(manifest: Record<string, unknown>): Record<string, unknown> | null {
  const group = SLOT_MUSIC_PHASE.slice('lazy:'.length);
  const budgets = (manifest.assetBudgets ?? {}) as { lazy?: Record<string, unknown> };
  const lazy = budgets.lazy ?? {};
  if (lazy[group] !== undefined || lazy[group.split('-')[0]!] !== undefined) return null;
  return { ...manifest, assetBudgets: { ...budgets, lazy: { ...lazy, [group]: { ...SLOT_MUSIC_BUDGET } } } };
}

/*
 * A game with a committed inventory must cover every pack its lock names (#4964). A picked asset from a new pack
 * refreshes the inventory from the host library, as `gm assets inventory` would; the gate still checks it against the
 * host. Returns null when there is nothing to refresh, or the refusal when the library cannot be read.
 */
async function refreshedInventory(
  text: string | null,
  next: AssetsLock,
  assetsRoot: string | undefined,
  path: string,
): Promise<string | Reason | null> {
  if (text === null) return null;
  const assetIds = next.assets.map((entry) => entry.id);
  const sourceIds = next.assets.flatMap(derivativeSourceIds);
  let uncovered: string[];
  try {
    uncovered = uncoveredPacks(parseLibraryInventory(text), [...assetIds, ...sourceIds]);
  } catch {
    return null; // The gate refuses an unreadable inventory with its own reason.
  }
  if (uncovered.length === 0) return null;
  const refusal: Reason = {
    code: 'rights',
    path,
    detail: `asset inventory does not cover ${uncovered.join(', ')} and could not be refreshed from the library`,
  };
  if (assetsRoot === undefined) return refusal;
  try {
    return await createLibraryInventory(assetsRoot, sourceIds, { assetIds });
  } catch {
    return refusal;
  }
}

/*
 * Adds the library lock entries of catalogue assets the editor picker set (#2341), so the game's next publish ships
 * them, and re-renders CREDITS.md from the new lock. Only ids on the game's allowlist with clean rights get in; an id
 * the lock already holds keeps its entry. Re-read on every retry so concurrent changes cannot overwrite one another.
 */
export async function lockSlotAssets(
  op: ExtractCommitOp<'lock_slot_assets'>,
  context: OperationContext,
): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const github = await context.app.forOwner(repository.owner);
  const identity = await context.app.identity();
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = await mainHead(github.request, repository);
    const folder = await metadataFolder(github.request, repository, base);
    const allowPath = gameSourcePath(folder, 'assets.allow.json');
    const lockPath = gameSourcePath(folder, 'assets.lock.json');
    const creditsPath = gameSourcePath(folder, 'CREDITS.md');
    const codeCreditsPath = gameSourcePath(folder, 'code-credits.json');
    const manifestPath = gameSourcePath(folder, 'gm.manifest.json');
    const [allowText, lockText, codeText, manifestText] = await Promise.all(
      [allowPath, lockPath, codeCreditsPath, manifestPath].map((path) =>
        readText(github.request, repository, path, base),
      ),
    );
    if (lockText === null) return refused('rights', 'assets.lock.json is missing', lockPath);
    const lock = AssetsLockSchema.parse(JSON.parse(lockText));
    const allowlist = AssetAllowlist.parse(allowText === null ? { version: 1, assets: [] } : JSON.parse(allowText));
    const listed = new Set(allowlist.assets.map((entry) => entry.id));
    const reasons = op.entries.flatMap((entry) => [
      ...(listed.has(entry.id)
        ? []
        : [{ code: 'rights' as const, path: allowPath, detail: `${entry.id}: not on the game's asset allowlist` }]),
      ...rightsReasons(entry, lock, repository, lockPath),
    ]);
    if (reasons.length > 0) return { ok: false, verdict: { allowed: false, reasons } };
    const held = new Set(lock.assets.map((entry) => entry.id));
    const fresh = [...new Map(op.entries.filter((entry) => !held.has(entry.id)).map((e) => [e.id, e])).values()];
    if (fresh.length === 0) return { ok: true, sha: base };

    const next = AssetsLockSchema.parse({
      ...lock,
      minor: ASSETS_SCHEMA_MINOR,
      assets: [...lock.assets, ...fresh].sort((left, right) => compareLockAssetIds(left.id, right.id)),
    });
    const code = codeText === null ? [] : codeCreditsSchema.parse(JSON.parse(codeText));
    const files = [
      { path: lockPath, content: `${JSON.stringify(next, null, 2)}\n` },
      { path: creditsPath, content: renderCredits(next, code) },
    ];
    const ogmDir = folder === 'ogm' ? folder : undefined;
    const coveredPath = inventoryPath(repository.path, ogmDir);
    const covered = await readInventory(github.request, repository, base, repository.path, ogmDir);
    const inventory = await refreshedInventory(covered, next, context.assetsRoot, coveredPath);
    if (typeof inventory === 'string') files.push({ path: coveredPath, content: inventory });
    else if (inventory !== null) return { ok: false, verdict: { allowed: false, reasons: [inventory] } };
    // A new game declares itself in src/manifest.ts and has no such file: its build takes the same budget by default.
    if (manifestText !== null && fresh.some((entry) => entry.phase === SLOT_MUSIC_PHASE)) {
      const budgeted = withSlotMusicBudget(JSON.parse(manifestText) as Record<string, unknown>);
      if (budgeted !== null) files.push({ path: manifestPath, content: `${JSON.stringify(budgeted, null, 2)}\n` });
    }
    const verdict = await context.gate.evaluate({
      kind: op.kind,
      gameId: op.gameId,
      repository,
      sha: base,
      files,
      gamePath: repository.path,
    });
    if (!verdict.allowed) return { ok: false, verdict };
    try {
      const parent = await github.request<{ tree: { sha: string } }>(
        'GET /repos/{owner}/{repo}/git/commits/{commit_sha}',
        { owner: repository.owner, repo: repository.name, commit_sha: base },
      );
      const tree = await createTreeFromFiles(github.request, repository, files, parent.data.tree.sha);
      const ids = fresh.map((entry) => entry.id);
      const message =
        ids.length === 1
          ? `assets: lock ${ids[0]} for ${repository.slug}`
          : `assets: lock ${ids.length} assets for ${repository.slug}\n\n${ids.join('\n')}`;
      const sha = await createCommit(github.request, repository, message, tree, identity, [base]);
      await github.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
        owner: repository.owner,
        repo: repository.name,
        ref: 'heads/main',
        sha,
        force: false,
      });
      return { ok: true, sha };
    } catch (error) {
      if (!(
        error instanceof GitHubRequestError &&
        error.status === 422 &&
        /fast.?forward|reference update failed/iu.test(error.message)
      ))
        throw error;
    }
  }
  return refused('denylist', 'main moved during slot asset lock');
}
