import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { HealthState, healthIdentity } from '../bin/game-health-state.ts';
import { checkMerged, isSha } from './standalone-evidence.mjs';
import {
  currentFacts,
  git,
  invalidate,
  locked,
  paths,
  prInfo,
  read,
  repositoryVisibility,
  run,
  save,
  withRefs,
} from './standalone-receipts.mjs';

function receiptFor(target, head, base, file) {
  const receipt = read(file);
  for (const key of ['slug', 'repo', 'checkout', 'port', 'pr']) {
    if (receipt[key] !== target[key]) throw new Error(`receipt ${key} does not match`);
  }
  if (receipt.head !== head || receipt.base !== base || !receipt.gameId)
    throw new Error('receipt head or base does not match');
  return receipt;
}
function onMain(checkout, commit, main) {
  try {
    git(checkout, 'merge-base', '--is-ancestor', commit, main);
    return true;
  } catch {
    return false;
  }
}
function published(receipt, current) {
  if (
    current.gameId !== receipt.gameId ||
    current.servingBuildSha !== receipt.sha ||
    current.publishedReleaseId !== receipt.releaseId ||
    current.servingBuildId !== receipt.buildId
  )
    throw new Error('the release is no longer the verified game and build');
}

function parseResult(output, ci, sha) {
  const begin = '\nOGM_STANDALONE_RECEIPT_BEGIN\n';
  const end = '\nOGM_STANDALONE_RECEIPT_END';
  const from = output.lastIndexOf(begin);
  if (from >= 0) {
    const to = output.indexOf(end, from + begin.length);
    if (to < 0) throw new Error('publisher did not finish its receipt; reconcile before retrying');
    const diagnostics = output.slice(0, from) + output.slice(to + end.length);
    if (diagnostics.trim()) process.stderr.write(`${diagnostics.trim()}\n`);
    output = output.slice(from + begin.length, to);
  }
  let result;
  try {
    result = JSON.parse(output);
  } catch {
    throw new Error('publisher did not return a receipt; reconcile before retrying');
  }
  if (
    result.state !== 'done' ||
    result.sha !== sha ||
    result.gameId !== ci.gameId ||
    !result.buildId ||
    !/^[a-f0-9]{64}$/u.test(result.artifactSha256 ?? '') ||
    result.publishResult === 'skipped'
  )
    throw new Error('publisher did not return a released build; reconcile before retrying');
  return result;
}

function finishReceipt(state, ci, sha, result, publisher, target, publishStartedAt) {
  const current = currentFacts(publisher, target);
  const release = {
    ...ci,
    sha,
    artifactSha256: result.artifactSha256,
    buildId: result.buildId,
    ...(result.prototypeReview ? { prototypeReview: result.prototypeReview } : {}),
    releaseId: current.publishedReleaseId,
    publishStartedAt,
    publishedAt: new Date().toISOString(),
  };
  published(release, current);
  if (!release.releaseId) throw new Error('release is not yet recorded; reconcile before retrying');
  save(state.release, release);
  return release;
}

export async function finishRelease({ target, head, base, publisher, executor, root }) {
  const state = paths(target, head, base);
  return locked(state.lock, async () => {
    const ci = receiptFor(target, head, base, state.ci);
    const registration = currentFacts(publisher, target);
    if (
      registration.gameId !== ci.gameId ||
      registration.repoVisibility !== ci.repoVisibility ||
      repositoryVisibility(target) !== ci.repoVisibility
    )
      throw new Error('registered game changed after CI');
    const pr = prInfo(target);
    const main = `refs/ogm-standalone/${randomUUID()}/main`;
    const sha = await withRefs(target.checkout, [main], async () => {
      git(
        target.checkout,
        '-c',
        'credential.helper=!gh auth git-credential',
        'fetch',
        '--no-tags',
        'origin',
        `+refs/heads/main:${main}`,
      );
      const merge = pr.mergeCommit?.oid;
      const tree = isSha(merge) ? git(target.checkout, 'rev-parse', `${merge}^{tree}`) : '';
      const parents = isSha(merge)
        ? git(target.checkout, 'rev-list', '--parents', '-n', '1', merge).split(' ').slice(1)
        : [];
      return checkMerged(ci, pr, tree, !!merge && onMain(target.checkout, merge, main), parents);
    });
    const intents = join(state.repo, 'publish-intents');
    mkdirSync(intents, { recursive: true, mode: 0o700 });
    const game = createHash('sha256').update(ci.gameId).digest('hex');
    const intentPath = join(intents, `${game}-${sha}.json`);
    const pending = join(state.dir, 'pending.json');
    if (existsSync(intentPath)) {
      if (!existsSync(pending) || existsSync(state.release))
        throw new Error('merge already submitted; reconcile the existing publish before retrying');
      const intent = read(intentPath);
      if (intent.gameId !== ci.gameId || intent.sha !== sha || !Number.isFinite(Date.parse(intent.startedAt)))
        throw new Error('publish intent is invalid');
      return finishReceipt(
        state,
        ci,
        sha,
        parseResult(JSON.stringify(read(pending)), ci, sha),
        publisher,
        target,
        intent.startedAt,
      );
    }
    const binding = Buffer.from(
      JSON.stringify({
        gameId: ci.gameId,
        slug: target.slug,
        repo: target.repo,
        repoVisibility: ci.repoVisibility,
        repoPath: '',
        checkout: target.checkout,
        daemonPort: target.port,
      }),
    ).toString('base64url');
    const publishStartedAt = new Date().toISOString();
    const intent = JSON.stringify({ gameId: ci.gameId, head, base, sha, startedAt: publishStartedAt });
    let output;
    try {
      output = run('bash', [
        join(root, 'ops/executor/standalone-publish.sh'),
        executor,
        target.slug,
        target.checkout,
        sha,
        publisher,
        binding,
        intentPath,
        intent,
      ]);
    } catch (error) {
      output = String(error.stdout ?? '');
      if (!existsSync(intentPath)) {
        if (output.trim()) process.stderr.write(`${output.trim()}\n`);
        throw new Error('publish preflight failed; rerun after correcting the error');
      }
      const result = parseResult(output, ci, sha);
      save(pending, result);
      throw new Error('publish is not complete; reconcile before retrying');
    }
    const result = parseResult(output, ci, sha);
    save(pending, result);
    if (result.publishResult === 'pending') {
      throw new Error('publish is not complete; reconcile before retrying');
    }
    return finishReceipt(state, ci, sha, result, publisher, target, publishStartedAt);
  });
}

function assertFreshHealth(healthState, release) {
  const checkedAt = Date.parse(release.publishStartedAt);
  for (const device of ['iphone', 'android']) {
    const observation = healthState.result({
      game: release.gameId,
      build: release.buildId,
      release: release.releaseId,
      role: 'player',
      device,
    });
    if (!Number.isFinite(checkedAt) || observation?.status !== 'passed' || observation.checkedAt < checkedAt)
      throw new Error('target release health did not produce fresh passing player observations');
  }
}

export async function verifyQa({ target, head, base, gm, health, gameHealth, root, publisher }) {
  const state = paths(target, head, base);
  return locked(state.lock, async () => {
    const release = receiptFor(target, head, base, state.release);
    published(release, currentFacts(publisher, target));
    try {
      run(health, ['--repo', root]);
    } catch (error) {
      if (error.status !== 75) throw error;
      process.stderr.write('Release-health sweep has pending work. Checking the exact release.\n');
    }
    try {
      run(gameHealth, ['--repo', root, '--game', release.gameId, '--build', release.buildId]);
    } catch (error) {
      if (error.status !== 3) throw error;
    }
    const healthState = new HealthState(await healthIdentity(), { readOnly: true });
    assertFreshHealth(healthState, release);
    if (!(await healthState.isCurrent())) throw new Error('release health deployment changed during verification');
    const out = join(state.dir, `qa-${randomUUID()}`);
    mkdirSync(out, { mode: 0o700 });
    run(process.execPath, [gm, 'qa', 'play-check', release.gameId, release.buildId, '--out', out]);
    const report = read(join(out, 'play-check.json'));
    if (report.verdict !== 'pass' || report.gameId !== release.gameId || report.buildId !== release.buildId)
      throw new Error('QA did not pass for the exact game and build');
    published(release, currentFacts(publisher, target));
    assertFreshHealth(healthState, release);
    if (!(await healthState.isCurrent())) throw new Error('release health deployment changed during verification');
    const result = {
      ...release,
      qa: { verdict: report.verdict, observedAt: new Date().toISOString(), health: 'pass', report: out },
    };
    invalidate(join(state.dir, 'qa.json'));
    save(join(state.dir, 'qa.json'), result);
    return result;
  });
}
