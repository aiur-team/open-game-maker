import { githubCheckoutRepository } from '../../packages/contracts/dist/repository-binding.js';

export const isSha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);

export function checkFacts(target, facts, registeredCheckout, origin) {
  if (facts.publishBindingVersion !== 1) throw new Error('the API does not enforce standalone publish bindings');
  if (target.slug.startsWith('qa-')) throw new Error('fixture is ineligible for release health');
  if (!facts.listed || facts.releaseState !== 'released' || !facts.publishedReleaseId || !facts.servingBuildId)
    throw new Error('standalone proof requires an already released, listed fixture');
  const repo = `${facts.repo?.owner}/${facts.repo?.name}`.toLowerCase();
  if (
    facts.slug !== target.slug ||
    !facts.gameId ||
    facts.repoPath !== '' ||
    repo !== target.repo.toLowerCase() ||
    facts.daemonPort !== target.port ||
    registeredCheckout !== target.checkout ||
    githubCheckoutRepository(origin) !== repo
  )
    throw new Error('registered standalone game, checkout, origin or daemon port does not match');
  return facts.gameId;
}

function checkIdentity(target, pr) {
  const repo = `${pr.headRepositoryOwner?.login}/${pr.headRepository?.name}`.toLowerCase();
  if (
    pr.number !== target.pr ||
    pr.baseRefName !== 'main' ||
    pr.isCrossRepository !== false ||
    repo !== target.repo.toLowerCase() ||
    !isSha(pr.headRefOid) ||
    !isSha(pr.baseRefOid)
  ) {
    throw new Error('pull request identity, repository, head or base does not match');
  }
}

export function checkPr(target, pr) {
  checkIdentity(target, pr);
  if (pr.state !== 'OPEN' || pr.isDraft !== false) throw new Error('pull request is not ready');
}

export function checkReady(target, before, after) {
  checkPr(target, after);
  if (before.headRefOid !== after.headRefOid || before.baseRefOid !== after.baseRefOid)
    throw new Error('pull request head or base changed during CI');
}

export function checkMerged(receipt, pr, mergedTree, onMain, parents) {
  checkIdentity(receipt, pr);
  const merge = pr.mergeCommit?.oid;
  if (
    pr.state !== 'MERGED' ||
    pr.headRefOid !== receipt.head ||
    !isSha(merge) ||
    !isSha(receipt.tree) ||
    mergedTree !== receipt.tree ||
    !Array.isArray(parents) ||
    parents.length !== 2 ||
    parents[0] !== receipt.base ||
    parents[1] !== receipt.head ||
    !onMain
  ) {
    throw new Error('merged commit is not the verified candidate on main');
  }
  return merge;
}
