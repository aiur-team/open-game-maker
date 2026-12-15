import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';

import { CommandError, UsageError } from '../command.js';
import { artifactDigest, artifactSchema } from './artifact.js';
import { rejectCheckoutFilters } from './checkout-filters.js';
import {
  acquireImportLock,
  canonicalCheckout,
  git,
  githubCredentialHelper,
  gitTransportEnvironment,
  hasSubmodules,
  ignoredInputs,
  isolatedGitEnvironment,
  remoteMatches,
  sourceChanged,
  type Environment,
} from './checkout.js';
import { buildGuardedImport, type ImportBuildOptions } from './guarded-build.js';
import { parseRecipe, recipeSchema } from './recipe.js';

export { buildStandaloneImport, verifyStandaloneImportBuild } from './guarded-build.js';
export type { ImportBuildOptions, ImportBuildReceipt, StandaloneImportSource } from './guarded-build.js';

type Fork = { fullName: string; parent: string; fork: boolean };
type ForkOptions = {
  env?: Environment;
  name?: string;
  createFork?: (repository: string, owner: string) => Promise<Fork>;
  cloneFork?: (repository: string, checkout: string) => Promise<void>;
  fetchFork?: (repository: string, checkout: string) => Promise<void>;
  fetchUpstream?: (repository: string, checkout: string) => Promise<void>;
};
const statusSchema = recipeSchema.extend({
  status: z.enum(['verifying', 'forked', 'building', 'built', 'failed']),
  fork: z.strictObject({
    repository: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9_][A-Za-z0-9._-]*$/),
    head: z.string().regex(/^[a-f0-9]{40}$/),
    initialHead: z.string().regex(/^[a-f0-9]{40}$/),
  }),
  sourceRevision: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  artifact: artifactSchema.optional(),
  lastSuccessfulBuild: z
    .strictObject({
      sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
      artifact: artifactSchema,
    })
    .optional(),
  failure: z.string().optional(),
});
export type ImportStatus = z.infer<typeof statusSchema>;

function statusPath(checkout: string): string {
  return join(checkout, '.git', 'ogm-import.json');
}

function writeStatus(checkout: string, status: ImportStatus): void {
  const target = statusPath(checkout);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

export function readImportStatus(checkout: string): ImportStatus {
  try {
    const status = statusSchema.parse(JSON.parse(readFileSync(statusPath(checkout), 'utf8')));
    if (status.status === 'built') {
      if (
        !status.sourceRevision ||
        status.sourceRevision !== status.fork.head ||
        status.artifact?.path !== status.build.artifact
      )
        throw new Error('inconsistent built record');
    } else if (status.sourceRevision || status.artifact) {
      throw new Error('inconsistent incomplete record');
    }
    return status;
  } catch {
    throw new CommandError('cannot read a valid import record in this checkout');
  }
}

export function inspectImportStatus(
  checkoutInput: string,
  env: Environment,
): ImportStatus & { freshness: 'current' | 'stale' | 'not-applicable' } {
  const checkout = canonicalCheckout(checkoutInput);
  const status = readImportStatus(checkout);
  if (status.status !== 'built' || !status.artifact) return { ...status, freshness: 'not-applicable' };
  try {
    const current =
      remoteMatches(checkout, 'origin', status.fork.repository, env) &&
      git(checkout, ['rev-parse', 'HEAD'], env) === status.sourceRevision &&
      !sourceChanged(checkout, status.build.artifact, env) &&
      !hasSubmodules(checkout, env) &&
      ignoredInputs(checkout, status.build.artifact, env).length === 0 &&
      status.artifact.algorithm === 'sha256-tree-v2' &&
      artifactDigest(checkout, status.build.artifact) === status.artifact.sha256;
    return { ...status, freshness: current ? 'current' : 'stale' };
  } catch {
    return { ...status, freshness: 'stale' };
  }
}

async function githubFork(
  repository: string,
  owner: string,
  name: string,
  revision: string,
  env: Environment,
): Promise<Fork> {
  const run = (args: string[]) =>
    spawnSync('gh', [args[0]!, '--hostname', 'github.com', ...args.slice(1)], {
      env: { ...env, GH_PROMPT_DISABLED: '1' },
      encoding: 'utf8',
      timeout: 30_000,
    });
  const endpoint = `repos/${owner}/${name}`;
  let response = run(['api', endpoint]);
  if (response.error || response.status !== 0) {
    if (!(response.stderr ?? '').includes('HTTP 404'))
      throw new CommandError('cannot inspect the destination repository; check GitHub access and retry');
    const user = run(['api', 'user', '--jq', '.login']);
    if (user.error || user.status !== 0) throw new CommandError('cannot identify the authenticated GitHub account');
    const args = ['api', '-X', 'POST', `repos/${repository}/forks`];
    if (user.stdout.trim().toLowerCase() !== owner.toLowerCase()) args.push('-f', `organization=${owner}`);
    if (name.toLowerCase() !== repository.split('/')[1]!.toLowerCase()) args.push('-f', `name=${name}`);
    const created = run(args);
    if (created.error || created.status !== 0)
      throw new CommandError('GitHub fork request failed; check GitHub access and retry');
    response = run(['api', endpoint]);
    // GitHub can accept a fork request before its repository becomes visible.
    for (const delay of [1000, 2000, 4000, 8000]) {
      if (response.error || response.status === 0 || !(response.stderr ?? '').includes('HTTP 404')) break;
      await new Promise((done) => setTimeout(done, delay));
      response = run(['api', endpoint]);
    }
  }
  let value: { full_name?: unknown; parent?: { full_name?: unknown }; fork?: unknown };
  try {
    if (response.error || response.status !== 0) throw new Error('fork is not visible yet');
    value = JSON.parse(response.stdout) as typeof value;
  } catch {
    throw new CommandError('cannot verify the GitHub fork; retry after GitHub finishes creating it');
  }
  if (
    typeof value.full_name !== 'string' ||
    typeof value.parent?.full_name !== 'string' ||
    typeof value.fork !== 'boolean'
  )
    throw new CommandError('GitHub did not return fork provenance');
  const fork = { fullName: value.full_name, parent: value.parent.full_name, fork: value.fork };
  if (
    !fork.fork ||
    fork.fullName.toLowerCase() !== `${owner}/${name}`.toLowerCase() ||
    fork.parent.toLowerCase() !== repository.toLowerCase()
  )
    throw new CommandError('fork does not match the requested upstream and owner');
  // Fork creation is asynchronous: wait briefly for the pinned commit before cloning. A later invocation can reuse it.
  for (const delay of [0, 1000, 2000, 4000, 8000]) {
    if (delay) await new Promise((done) => setTimeout(done, delay));
    const ready = run(['api', `${endpoint}/commits/${revision}`]);
    if (!ready.error && ready.status === 0) return fork;
    if (!/HTTP (404|409|422)/.test(ready.stderr ?? ''))
      throw new CommandError('cannot verify the pinned fork revision; check GitHub access and retry');
  }
  throw new CommandError(
    'the pinned fork revision is not available yet; retry after GitHub finishes creating the fork',
  );
}

export async function forkImport(
  recipeInput: unknown,
  owner: string,
  checkoutInput: string,
  options: ForkOptions = {},
): Promise<ImportStatus> {
  const recipe = parseRecipe(recipeInput);
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(owner))
    throw new UsageError('invalid fork owner', 'pass a GitHub user or organization name');
  const name = options.name ?? recipe.upstream.repository.split('/')[1]!;
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(name))
    throw new UsageError('invalid fork name', 'pass a GitHub repository name');
  const requestedCheckout = resolve(checkoutInput);
  let parent: string;
  try {
    parent = realpathSync(dirname(requestedCheckout));
  } catch {
    throw new CommandError('checkout parent directory does not exist');
  }
  const checkout = join(parent, basename(requestedCheckout));
  let pending: ImportStatus | undefined;
  if (existsSync(checkout)) {
    try {
      const candidate = readImportStatus(checkout);
      const savedRecipe = {
        version: candidate.version,
        upstream: candidate.upstream,
        engine: candidate.engine,
        adapter: candidate.adapter,
        licenses: candidate.licenses,
        capabilities: candidate.capabilities,
        build: candidate.build,
      };
      if (candidate.status !== 'verifying' || JSON.stringify(savedRecipe) !== JSON.stringify(recipe)) throw new Error();
      pending = candidate;
    } catch {
      throw new CommandError('checkout already exists');
    }
  }
  let lock = pending ? acquireImportLock(checkout) : undefined;
  try {
    if (pending && JSON.stringify(readImportStatus(checkout)) !== JSON.stringify(pending))
      throw new CommandError('partial checkout changed; inspect it before retrying');
    const env = options.env ?? {};
    try {
      git(parent, ['rev-parse', '--show-toplevel'], env);
      throw new CommandError('checkout must be outside an existing Git repository');
    } catch (error) {
      if (error instanceof CommandError) throw error;
    }
    const expected = `${owner}/${name}`;
    if (pending) {
      try {
        if (
          pending.fork.repository.toLowerCase() !== expected.toLowerCase() ||
          !remoteMatches(checkout, 'origin', expected, env)
        )
          throw new Error('fork mismatch');
        const onlyGit = readdirSync(checkout).every((entry) => entry === '.git');
        const alreadyCheckedOut =
          git(checkout, ['rev-parse', 'HEAD'], env) === recipe.upstream.revision &&
          !git(checkout, ['status', '--porcelain', '--untracked-files=all'], env);
        if (!onlyGit && !alreadyCheckedOut) throw new Error('partial checkout contains changes');
      } catch {
        throw new CommandError('partial checkout changed; inspect it before retrying');
      }
    }
    const fork = await (
      options.createFork ??
      ((repository, target) => githubFork(repository, target, name, recipe.upstream.revision, env))
    )(recipe.upstream.repository, owner);
    if (
      !fork.fork ||
      fork.fullName.toLowerCase() !== expected.toLowerCase() ||
      fork.parent.toLowerCase() !== recipe.upstream.repository.toLowerCase()
    )
      throw new CommandError('fork does not match the requested upstream and owner');
    const clone =
      options.cloneFork ??
      (async (repository: string, destination: string) => {
        const result = spawnSync(
          'git',
          [
            '-c',
            'core.hooksPath=/dev/null',
            ...githubCredentialHelper,
            'clone',
            '--no-checkout',
            `https://github.com/${repository}.git`,
            destination,
          ],
          {
            env: gitTransportEnvironment(env),
            stdio: 'ignore',
            timeout: 5 * 60_000,
          },
        );
        if (result.error || result.status !== 0)
          throw new CommandError('fork clone failed; check access and retry with a new checkout path');
      });
    if (!pending) {
      await clone(fork.fullName, checkout);
      lock = acquireImportLock(checkout);
    }
    let verificationStage = 'fork origin';
    try {
      if (!remoteMatches(checkout, 'origin', fork.fullName, env)) throw new Error('origin mismatch');
      const head = pending?.fork.initialHead ?? git(checkout, ['rev-parse', 'refs/remotes/origin/HEAD'], env);
      if (!pending)
        writeStatus(checkout, {
          ...recipe,
          status: 'verifying',
          fork: { repository: fork.fullName, head, initialHead: head },
        });
      verificationStage = 'fork fetch';
      const fetchFork =
        options.fetchFork ??
        (async (repository: string, destination: string) => {
          if (!remoteMatches(destination, 'origin', repository, env)) throw new Error('fork remote mismatch');
          git(
            destination,
            [
              'fetch',
              '--prune',
              '--no-tags',
              'origin',
              '+refs/heads/*:refs/remotes/origin/*',
              '+refs/tags/*:refs/ogm-fork-tags/*',
            ],
            env,
          );
        });
      await fetchFork(fork.fullName, checkout);
      const fetchUpstream =
        options.fetchUpstream ??
        (async (repository: string, destination: string) => {
          const remotes = git(destination, ['remote'], env).split('\n');
          if (!remotes.includes('upstream'))
            git(destination, ['remote', 'add', 'upstream', `https://github.com/${repository}.git`], env);
          if (!remoteMatches(destination, 'upstream', repository, env)) throw new Error('upstream remote mismatch');
          git(
            destination,
            [
              'fetch',
              '--prune',
              '--no-tags',
              'upstream',
              '+refs/heads/*:refs/remotes/upstream/*',
              '+refs/tags/*:refs/ogm-upstream-tags/*',
            ],
            env,
          );
        });
      verificationStage = 'upstream fetch';
      await fetchUpstream(recipe.upstream.repository, checkout);
      verificationStage = 'upstream revision';
      git(checkout, ['cat-file', '-e', `${recipe.upstream.revision}^{commit}`], env);
      const upstreamRefs = git(
        checkout,
        [
          'for-each-ref',
          '--format=%(refname)',
          '--contains',
          recipe.upstream.revision,
          'refs/remotes/upstream/',
          'refs/ogm-upstream-tags/',
        ],
        env,
      );
      const forkRefs = git(
        checkout,
        [
          'for-each-ref',
          '--format=%(refname)',
          '--contains',
          recipe.upstream.revision,
          'refs/remotes/origin/',
          'refs/ogm-fork-tags/',
        ],
        env,
      );
      if (!upstreamRefs || !forkRefs) throw new Error('revision is not on an advertised upstream and fork ref');
      verificationStage = 'checkout';
      rejectCheckoutFilters(checkout, recipe.upstream.revision, isolatedGitEnvironment(env));
      if (!pending || readdirSync(checkout).every((entry) => entry === '.git'))
        git(checkout, ['checkout', '--detach', recipe.upstream.revision], env);
      const status: ImportStatus = {
        ...recipe,
        status: 'forked',
        fork: { repository: fork.fullName, head, initialHead: head },
      };
      writeStatus(checkout, status);
      return status;
    } catch (error) {
      const failure = `${verificationStage} verification failed`;
      try {
        const status = readImportStatus(checkout);
        if (status.status === 'verifying') writeStatus(checkout, { ...status, failure });
      } catch {
        // A failure before the pending record exists leaves the checkout for the operator to inspect.
      }
      if (error instanceof CommandError) throw error;
      throw new CommandError(`${failure}; inspect the checkout before retrying`);
    }
  } finally {
    if (lock) rmdirSync(lock);
  }
}

export async function buildImport(
  checkoutInput: string,
  env: Environment,
  options: ImportBuildOptions = {},
): Promise<ImportStatus> {
  const checkout = canonicalCheckout(checkoutInput);
  readImportStatus(checkout);
  const lock = acquireImportLock(checkout);
  try {
    const previous = readImportStatus(checkout);
    if (previous.status === 'verifying')
      throw new CommandError('fork provenance is not verified; resume the import first');
    const building: ImportStatus = { ...previous, status: 'building' };
    if (previous.status === 'built' && previous.sourceRevision && previous.artifact) {
      building.lastSuccessfulBuild = { sourceRevision: previous.sourceRevision, artifact: previous.artifact };
    }
    delete building.artifact;
    delete building.failure;
    delete building.sourceRevision;
    writeStatus(checkout, building);
    try {
      const result = await buildGuardedImport(checkout, previous.fork, previous, env, options);
      const built: ImportStatus = {
        ...building,
        ...result,
        status: 'built',
        fork: { ...building.fork, head: result.sourceRevision },
      };
      writeStatus(checkout, built);
      return built;
    } catch (error) {
      const failure = error instanceof CommandError ? error.message : 'build, source, or artifact verification failed';
      writeStatus(checkout, { ...building, status: 'failed', failure });
      throw new CommandError(failure);
    }
  } finally {
    rmdirSync(lock);
  }
}
