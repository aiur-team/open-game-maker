import { basename } from 'node:path';

import {
  AssetAllowlist,
  AssetDislikes,
  AssetPackRules,
  AssetScope,
  EMPTY_ASSET_SCOPE,
  serializeAssetAllowlist,
  serializeAssetScope,
  serializeAssetPackRules,
  updateAssetAllowlist as updateList,
  updateAssetPackRules,
} from '@ogm/contracts';

import { mainHead } from '../boundary/inputs.js';
import { GitHubRequestError } from '../github-request.js';
import { refused } from '../result.js';
import type { CommitResult } from '../types.js';
import type { OperationContext } from './context.js';
import { createCommit, createTreeFromFiles } from './git-data.js';
import type { ExtractCommitOp } from './operation-types.js';

/** Re-read on every retry so concurrent selections cannot overwrite one another. */
export async function updateAssetAllowlist(
  op: ExtractCommitOp<'update_asset_allowlist'>,
  context: OperationContext,
): Promise<CommitResult> {
  const repository = await context.repos.resolve(op.gameId);
  const slug = basename(repository.path);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) return refused('path', 'invalid game folder');
  const folder = `docs/${slug}`;
  const path = `${folder}/assets.allow.json`;
  const rulesPath = `${folder}/assets.pack-rules.json`;
  const dislikesPath = `${folder}/assets.dislikes.json`;
  const scopePath = `${folder}/assets.scope.json`;
  const wantsScope = op.scope !== undefined || op.includeScope === true;
  const github = await context.app.forOwner(repository.owner);
  const identity = await context.app.identity();
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = await mainHead(github.request, repository);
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
    let dislikes: import('@ogm/contracts').AssetDislike[] = [];
    if (op.includeDislikes || op.dislikes?.length || op.additions.length || op.restore?.length) {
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
    const scopeResult = (value: AssetScope) => (op.includeScope ? { scope: value } : {});
    const dislikeResult = (value: typeof dislikes) => (op.includeDislikes ? { dislikes: value } : {});
    if (
      op.scope === undefined &&
      !op.additions.length &&
      !op.removals.length &&
      !op.packAdditions?.length &&
      !op.packRemovals?.length &&
      !op.exclusions?.length &&
      !op.restore?.length &&
      !op.dislikes?.length
    )
      return {
        ok: true,
        sha: base,
        allowlist: current,
        ...(hasRules && op.includePackRules ? { packRules: rules } : {}),
        ...dislikeResult(dislikes),
        ...scopeResult(scope),
      };
    const dislikedIds = op.dislikes?.map(({ id }) => id) ?? [];
    const next = updateList(current, op.additions, [...op.removals, ...dislikedIds]);
    const nextRules = updateAssetPackRules(rules, {
      packAdditions: op.packAdditions,
      packRemovals: op.packRemovals,
      exclusions: op.exclusions,
      restore: op.restore,
    });
    const dislikeById = new Map(dislikes.map((entry) => [entry.id, entry]));
    for (const entry of op.dislikes ?? []) if (!dislikeById.has(entry.id)) dislikeById.set(entry.id, entry);
    for (const id of op.restore ?? []) dislikeById.delete(id);
    for (const { id } of op.additions) dislikeById.delete(id);
    const nextDislikes = [...dislikeById.values()].sort((a, b) => a.id.localeCompare(b.id));
    const dislikesContent = JSON.stringify(nextDislikes, null, 2);
    const dislikesChanged = dislikesContent !== JSON.stringify(dislikes, null, 2);
    const content = serializeAssetAllowlist(next);
    const rulesContent = serializeAssetPackRules(nextRules);
    const listChanged = content !== serializeAssetAllowlist(current);
    const rulesChanged = rulesContent !== serializeAssetPackRules(rules);
    const scopeContent = op.scope ? serializeAssetScope(op.scope) : undefined;
    const nextScope = scopeContent ? (JSON.parse(scopeContent) as AssetScope) : scope;
    const scopeChanged = scopeContent !== undefined && scopeContent !== serializeAssetScope(scope);
    if (!listChanged && !rulesChanged && !scopeChanged && !dislikesChanged)
      return {
        ok: true,
        sha: base,
        allowlist: current,
        ...(hasRules && op.includePackRules ? { packRules: rules } : {}),
        ...dislikeResult(dislikes),
        ...scopeResult(scope),
      };
    const files = [
      ...(listChanged ? [{ path, content }] : []),
      ...(rulesChanged ? [{ path: rulesPath, content: rulesContent }] : []),
      ...(dislikesChanged ? [{ path: dislikesPath, content: `${dislikesContent}\n` }] : []),
      ...(scopeChanged && scopeContent ? [{ path: scopePath, content: scopeContent }] : []),
    ];
    const verdict = await context.gate.evaluate({
      kind: op.kind,
      gameId: op.gameId,
      repository,
      sha: base,
      files,
      gamePath: folder,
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
      const sha = await createCommit(github.request, repository, `assets: update ${slug}`, tree, identity, [base]);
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
        ...dislikeResult(nextDislikes),
        ...scopeResult(nextScope),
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
