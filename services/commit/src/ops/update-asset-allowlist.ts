import {
  AssetAllowlist,
  AssetDecisions,
  AssetDislikes,
  type AssetDislike,
  AssetPackRules,
  AssetScope,
  assetDislikesForDecisions,
  changedSelectionDecisions,
  EMPTY_ASSET_SCOPE,
  gameSourcePath,
  serializeAssetAllowlist,
  serializeAssetDecisions,
  serializeAssetScope,
  serializeAssetPackRules,
  updateAssetAllowlist as updateList,
  updateAssetDecisions,
  updateAssetPackRules,
} from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { createCommit, createTreeFromFiles } from './git-data.js';
import { metadataFolder } from './metadata-folder.js';
import type { ExtractCommitOp } from './operation-types.js';
import { storedCommit } from './stored-commit.js';

/** Re-read on every retry so concurrent selections cannot overwrite one another. */
export async function updateAssetAllowlist(
  op: ExtractCommitOp<'update_asset_allowlist'>,
  context: OperationContext,
): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const wantsScope = op.scope !== undefined || op.includeScope === true;
  const wantsDecisions = op.decisions !== undefined || op.includeDecisions || op.includeDislikes || op.dislikes?.length;
  const github = await context.app.forOwner(repository.owner);
  const identity = await context.app.identity();
  for (let attempt = 0; attempt < 3; attempt++) {
    const base =
      op.at === undefined
        ? await mainHead(github.request, repository)
        : (await storedCommit(context, github.request, op.gameId, repository, op.at)).sha;
    const folder = await metadataFolder(github.request, repository, base);
    const path = gameSourcePath(folder, 'assets.allow.json');
    const rulesPath = gameSourcePath(folder, 'assets.pack-rules.json');
    const dislikesPath = gameSourcePath(folder, 'assets.dislikes.json');
    const scopePath = gameSourcePath(folder, 'assets.scope.json');
    const decisionsPath = gameSourcePath(folder, 'assets.decisions.json');
    let current: AssetAllowlist = { version: 1, assets: [] };
    let rules: AssetPackRules = { version: 1, packs: [], excluded: [] };
    let hasRules = false;
    try {
      const result = await github.request<{ content: string; encoding: string }>(
        'GET /repos/{owner}/{repo}/contents/{path}',
        {
          owner: repository.owner,
          repo: repository.name,
          path,
          ref: base,
        },
      );
      if (result.data.encoding !== 'base64') return refused('denylist', 'invalid allowlist encoding', path);
      current = AssetAllowlist.parse(JSON.parse(Buffer.from(result.data.content, 'base64').toString('utf8')));
    } catch (error) {
      if (!(error instanceof GitHubRequestError && error.status === 404)) throw error;
    }
    let dislikes: AssetDislike[] = [];
    if (
      op.includeDislikes ||
      op.dislikes?.length ||
      op.additions.length ||
      op.restore?.length ||
      op.decisions?.length
    ) {
      try {
        const result = await github.request<{ content: string; encoding: string }>(
          'GET /repos/{owner}/{repo}/contents/{path}',
          { owner: repository.owner, repo: repository.name, path: dislikesPath, ref: base },
        );
        if (result.data.encoding !== 'base64')
          return refused('denylist', 'invalid asset dislikes encoding', dislikesPath);
        dislikes = AssetDislikes.parse(JSON.parse(Buffer.from(result.data.content, 'base64').toString('utf8')));
      } catch (error) {
        if (!(error instanceof GitHubRequestError && error.status === 404)) throw error;
      }
    }
    try {
      const result = await github.request<{ content: string; encoding: string }>(
        'GET /repos/{owner}/{repo}/contents/{path}',
        {
          owner: repository.owner,
          repo: repository.name,
          path: rulesPath,
          ref: base,
        },
      );
      if (result.data.encoding !== 'base64') return refused('denylist', 'invalid pack rules encoding', rulesPath);
      rules = AssetPackRules.parse(JSON.parse(Buffer.from(result.data.content, 'base64').toString('utf8')));
      hasRules = true;
    } catch (error) {
      if (!(error instanceof GitHubRequestError && error.status === 404)) throw error;
    }
    let scope: AssetScope = EMPTY_ASSET_SCOPE;
    // Read only when asked: callers that never touch the scope keep their request count and response shape.
    if (wantsScope) {
      try {
        const result = await github.request<{ content: string; encoding: string }>(
          'GET /repos/{owner}/{repo}/contents/{path}',
          { owner: repository.owner, repo: repository.name, path: scopePath, ref: base },
        );
        if (result.data.encoding !== 'base64') return refused('denylist', 'invalid asset scope encoding', scopePath);
        scope = AssetScope.parse(JSON.parse(Buffer.from(result.data.content, 'base64').toString('utf8')));
      } catch (error) {
        if (!(error instanceof GitHubRequestError && error.status === 404)) throw error;
      }
    }
    let decisions: AssetDecisions = { version: 1, assets: [] };
    if (wantsDecisions) {
      let contents: { content: string; encoding: string; sha?: string } | undefined;
      try {
        const result = await github.request<{ content: string; encoding: string; sha?: string }>(
          'GET /repos/{owner}/{repo}/contents/{path}',
          { owner: repository.owner, repo: repository.name, path: decisionsPath, ref: base },
        );
        contents = result.data;
      } catch (error) {
        if (!(error instanceof GitHubRequestError && error.status === 404)) throw error;
      }
      if (contents) {
        if (contents.encoding === 'none' && contents.sha && /^[a-f0-9]{40}$/iu.test(contents.sha)) {
          const blob = await github.request<{ content: string; encoding: string }>(
            'GET /repos/{owner}/{repo}/git/blobs/{file_sha}',
            { owner: repository.owner, repo: repository.name, file_sha: contents.sha },
          );
          contents = blob.data;
        }
        if (contents.encoding !== 'base64')
          return refused('denylist', 'invalid asset decisions encoding', decisionsPath);
        decisions = AssetDecisions.parse(JSON.parse(Buffer.from(contents.content, 'base64').toString('utf8')));
      }
    }
    const scopeResult = (value: AssetScope) => (op.includeScope ? { scope: value } : {});
    const dislikeResult = (legacy: AssetDislike[], canonical: AssetDecisions) =>
      op.includeDislikes ? { dislikes: assetDislikesForDecisions(legacy, canonical) } : {};
    const decisionsResult = (value: AssetDecisions) => (op.includeDecisions ? { decisions: value } : {});
    if (
      op.scope === undefined &&
      !op.additions.length &&
      !op.removals.length &&
      !op.packAdditions?.length &&
      !op.packRemovals?.length &&
      !op.exclusions?.length &&
      !op.restore?.length &&
      !op.dislikes?.length &&
      !op.decisions?.length
    )
      return {
        ok: true,
        sha: base,
        allowlist: current,
        ...(hasRules && op.includePackRules ? { packRules: rules } : {}),
        ...dislikeResult(dislikes, decisions),
        ...scopeResult(scope),
        ...decisionsResult(decisions),
      };
    if (op.at !== undefined) return refused('denylist', 'asset choices change only on main', path);
    const previousDecisions = new Map(decisions.assets.map((entry) => [entry.id, entry]));
    const dislikeById = new Map(dislikes.map((entry) => [entry.id, entry]));
    const explicitUpdates = new Set(op.decisions?.map(({ id }) => id));
    const stale = new Set<string>();
    for (const entry of [...(op.dislikes ?? []), ...(op.decisions ?? [])]) {
      const previous = previousDecisions.get(entry.id);
      const last = previous ?? dislikeById.get(entry.id);
      if (
        ('source' in entry && previous && !explicitUpdates.has(entry.id)) ||
        (last && Date.parse(last.at) > Date.parse(entry.at))
      )
        stale.add(entry.id);
    }
    const fresh = <T extends { id: string }>(entries: readonly T[]) => entries.filter((entry) => !stale.has(entry.id));
    const freshIds = (ids: readonly string[] | undefined) => ids?.filter((id) => !stale.has(id));
    const additions = fresh(op.additions);
    const removals = freshIds(op.removals) ?? [];
    const dislikeUpdates = fresh(op.dislikes ?? []);
    const next = updateList(current, additions, [...removals, ...dislikeUpdates.map(({ id }) => id)]);
    const restores = freshIds(op.restore);
    const nextRules = updateAssetPackRules(rules, {
      packAdditions: op.packAdditions,
      packRemovals: op.packRemovals,
      exclusions: freshIds(op.exclusions),
      restore: restores,
    });
    const content = serializeAssetAllowlist(next);
    const rulesContent = serializeAssetPackRules(nextRules);
    const listChanged = content !== serializeAssetAllowlist(current);
    const rulesChanged = rulesContent !== serializeAssetPackRules(rules);
    const scopeContent = op.scope ? serializeAssetScope(op.scope) : undefined;
    const nextScope = scopeContent ? (JSON.parse(scopeContent) as AssetScope) : scope;
    const scopeChanged = scopeContent !== undefined && scopeContent !== serializeAssetScope(scope);
    const restored = new Set(restores);
    const resetDislike = (entry: AssetDecisions['assets'][number]) =>
      entry.state === 'not-yet' && restored.has(entry.id);
    const freshDecisions = fresh(op.decisions ?? []);
    const selection = freshDecisions.filter((entry) => !resetDislike(entry));
    const decisionUpdates = op.preserveUnchangedDecisions
      ? changedSelectionDecisions(current, next, rules, nextRules, selection)
      : selection;
    // Restoring an atlas exclusion clears a real dislike while retaining other decisions' provenance.
    for (const entry of freshDecisions.filter(resetDislike)) {
      const previous = previousDecisions.get(entry.id);
      if (previous ? previous.state === 'disliked' : dislikeById.has(entry.id)) decisionUpdates.push(entry);
    }
    const nextDecisions = updateAssetDecisions(decisions, decisionUpdates);
    const decisionsContent = serializeAssetDecisions(nextDecisions);
    const decisionsChanged = decisionsContent !== serializeAssetDecisions(decisions);
    for (const entry of dislikeUpdates)
      if (explicitUpdates.has(entry.id) || !dislikeById.has(entry.id)) dislikeById.set(entry.id, entry);
    for (const id of restores ?? []) dislikeById.delete(id);
    for (const { id } of additions) dislikeById.delete(id);
    for (const entry of decisionUpdates) if (entry.state !== 'disliked') dislikeById.delete(entry.id);
    const nextDislikes = [...dislikeById.values()].sort((a, b) => a.id.localeCompare(b.id));
    const dislikesContent = JSON.stringify(nextDislikes, null, 2);
    const dislikesChanged = dislikesContent !== JSON.stringify(dislikes, null, 2);
    if (!listChanged && !rulesChanged && !scopeChanged && !dislikesChanged && !decisionsChanged)
      return {
        ok: true,
        sha: base,
        allowlist: current,
        ...(hasRules && op.includePackRules ? { packRules: rules } : {}),
        ...dislikeResult(dislikes, decisions),
        ...scopeResult(scope),
        ...decisionsResult(decisions),
      };
    const files = [
      ...(listChanged ? [{ path, content }] : []),
      ...(rulesChanged ? [{ path: rulesPath, content: rulesContent }] : []),
      ...(dislikesChanged ? [{ path: dislikesPath, content: `${dislikesContent}\n` }] : []),
      ...(scopeChanged && scopeContent ? [{ path: scopePath, content: scopeContent }] : []),
      ...(decisionsChanged ? [{ path: decisionsPath, content: decisionsContent }] : []),
    ];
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
        {
          owner: repository.owner,
          repo: repository.name,
          commit_sha: base,
        },
      );
      const tree = await createTreeFromFiles(github.request, repository, files, parent.data.tree.sha);
      const sha = await createCommit(github.request, repository, `assets: update ${repository.slug}`, tree, identity, [
        base,
      ]);
      await github.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
        owner: repository.owner,
        repo: repository.name,
        ref: 'heads/main',
        sha,
        force: false,
      });
      return {
        ok: true,
        sha,
        allowlist: next,
        ...((hasRules || rulesChanged) && op.includePackRules ? { packRules: nextRules } : {}),
        ...dislikeResult(nextDislikes, nextDecisions),
        ...scopeResult(nextScope),
        ...decisionsResult(nextDecisions),
      };
    } catch (error) {
      if (!(
        error instanceof GitHubRequestError &&
        error.status === 422 &&
        /fast.?forward|reference update failed/iu.test(error.message)
      ))
        throw error;
    }
  }
  return refused('denylist', 'main moved during allowlist update');
}
