import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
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
import { artifactDigest, copyArtifact } from './artifact.js';
import { rejectCheckoutFilters } from './checkout-filters.js';
import { removePrivateTree } from './cleanup.js';
import { expandIgnoredInputs } from './ignored-inputs.js';
import { runRecipeStep } from './process.js';
import { createImportSandbox, type SandboxOptions } from './sandbox.js';
import { parseRecipe, recipeSchema } from './recipe.js';

type Environment = Record<string, string | undefined>;
type Fork = { fullName: string; parent: string; fork: boolean };
type ForkOptions = {
  env?: Environment;
  name?: string;
  createFork?: (repository: string, owner: string) => Promise<Fork>;
  cloneFork?: (repository: string, checkout: string) => Promise<void>;
  fetchFork?: (repository: string, checkout: string) => Promise<void>;
  fetchUpstream?: (repository: string, checkout: string) => Promise<void>;
};
type BuildOptions = Partial<SandboxOptions> & { stepTimeoutMs?: number };

const artifactSchema = z.strictObject({
  path: z.string(),
  algorithm: z.enum(['sha256-tree-v1', 'sha256-tree-v2']),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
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

// Build commands receive ordinary tool locations only. They do not inherit API or GitHub tokens.
function childEnvironment(env: Environment): Environment {
  const child: Environment = { GIT_TERMINAL_PROMPT: '0', CI: '1' };
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CACHE_HOME', 'PNPM_HOME', 'COREPACK_HOME']) {
    if (env[name] !== undefined) child[name] = env[name];
  }
  return child;
}

// Only trusted Git transport processes need GitHub credentials; recipe steps never receive them.
function gitTransportEnvironment(env: Environment): Environment {
  const child = childEnvironment(env);
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_CONFIG_DIR', 'XDG_CONFIG_HOME']) {
    if (env[name] !== undefined) child[name] = env[name];
  }
  return child;
}

function isolatedGitEnvironment(env: Environment): Environment {
  return {
    ...childEnvironment(env),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_LFS_SKIP_SMUDGE: '1',
  };
}

const githubCredentialHelper = [
  '-c',
  'credential.helper=',
  '-c',
  'credential.https://github.com.helper=!gh auth git-credential',
];

function git(checkout: string, args: string[], env: Environment, trim = true): string {
  const transport = args[0] === 'fetch' || args[0] === 'remote';
  const output = execFileSync(
    'git',
    ['-C', checkout, '-c', 'core.hooksPath=/dev/null', ...(args[0] === 'fetch' ? githubCredentialHelper : []), ...args],
    {
      env: transport ? gitTransportEnvironment(env) : isolatedGitEnvironment(env),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 10 * 1024 * 1024,
      timeout: 5 * 60_000,
    },
  );
  return trim ? output.trim() : output;
}

function remoteMatches(checkout: string, remote: string, repository: string, env: Environment): boolean {
  const origin = git(checkout, ['remote', 'get-url', remote], env).replace(/\.git$/i, '');
  const parsed = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/]+)\/([^/]+)$/i.exec(
    origin,
  );
  return parsed !== null && `${parsed[1]}/${parsed[2]}`.toLowerCase() === repository.toLowerCase();
}

function statusPath(checkout: string): string {
  return join(checkout, '.git', 'ogm-import.json');
}

function acquireImportLock(checkout: string): string {
  const lock = join(checkout, '.git', 'ogm-import.lock');
  try {
    mkdirSync(lock);
    return lock;
  } catch {
    throw new CommandError('import is locked; inspect any running import or build before removing the lock');
  }
}

function canonicalCheckout(path: string): string {
  try {
    return realpathSync(resolve(path));
  } catch {
    throw new CommandError('cannot read a valid import record in this checkout');
  }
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

function sourceChanged(checkout: string, artifact: string, env: Environment): boolean {
  if (git(checkout, ['status', '--porcelain', '--untracked-files=no'], env)) return true;
  return git(checkout, ['ls-files', '--others', '--exclude-standard', '-z'], env, false)
    .split('\0')
    .filter(Boolean)
    .some((path) => path !== artifact && !path.startsWith(`${artifact}/`));
}

function ignoredInputs(checkout: string, artifact: string, env: Environment): string[] {
  const roots = git(
    checkout,
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    env,
    false,
  )
    .split('\0')
    .filter(Boolean);
  return expandIgnoredInputs(checkout, artifact, roots);
}

function hasSubmodules(checkout: string, env: Environment): boolean {
  return git(checkout, ['ls-files', '--stage', '-z'], env, false)
    .split('\0')
    .some((entry) => entry.startsWith('160000 '));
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

function verifyEvidence(
  checkout: string,
  revision: string,
  path: string,
  expected: string,
  env: Environment,
  label: string,
): Buffer {
  try {
    const tree = git(checkout, ['ls-tree', '-z', revision, '--', `:(literal)${path}`], env, false);
    const entry = /^100(644|755) blob [a-f0-9]{40}\t([^\0]*)\0$/u.exec(tree);
    if (!entry || entry[2] !== path) throw new Error('not a regular tracked file');
    const content = execFileSync(
      'git',
      ['-C', checkout, '-c', 'core.hooksPath=/dev/null', 'show', `${revision}:${path}`],
      {
        env: isolatedGitEnvironment(env),
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 10 * 1024 * 1024,
      },
    );
    if (createHash('sha256').update(content).digest('hex') !== expected) throw new Error('digest mismatch');
    return content;
  } catch {
    throw new CommandError(`${label} does not match its pinned tracked file: ${path}`);
  }
}

export async function buildImport(
  checkoutInput: string,
  env: Environment,
  options: BuildOptions = {},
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
      if (!remoteMatches(checkout, 'origin', previous.fork.repository, env))
        throw new CommandError('checkout origin no longer matches the recorded fork');
      const sourceRevision = git(checkout, ['rev-parse', 'HEAD'], env);
      git(checkout, ['merge-base', '--is-ancestor', previous.upstream.revision, sourceRevision], env);
      rejectCheckoutFilters(checkout, sourceRevision, isolatedGitEnvironment(env));
      if (git(checkout, ['status', '--porcelain', '--untracked-files=all'], env))
        throw new CommandError('checkout has uncommitted or untracked files');
      if (hasSubmodules(checkout, env))
        throw new CommandError('submodules are not supported; use a self-contained source tree');
      if (ignoredInputs(checkout, previous.build.artifact, env).length)
        throw new CommandError('checkout has ignored files; inspect and remove them before building');
      const adapterEvidence = verifyEvidence(
        checkout,
        sourceRevision,
        previous.adapter.evidence.path,
        previous.adapter.evidence.sha256,
        env,
        'adapter evidence',
      );
      try {
        const recorded = JSON.parse(adapterEvidence.toString('utf8')) as Record<string, unknown>;
        if (
          recorded.name !== previous.adapter.name ||
          recorded.version !== previous.adapter.version ||
          recorded.revision !== previous.adapter.revision
        )
          throw new Error('adapter provenance differs');
      } catch {
        throw new CommandError('adapter evidence does not match the pinned adapter name, version and revision');
      }
      for (const license of previous.licenses)
        verifyEvidence(checkout, sourceRevision, license.path, license.sha256, env, 'license evidence');
      if (existsSync(join(checkout, previous.build.artifact)))
        throw new CommandError('artifact path already exists; remove the old output before building');
      if (!options.sandboxBinary) throw new CommandError('an installed native sandbox binary is required');
      const buildRoot = mkdtempSync(join(dirname(checkout), '.ogm-import-build-'));
      let built: ImportStatus;
      try {
        const snapshot = join(buildRoot, 'checkout');
        execFileSync(
          'git',
          ['-c', 'core.hooksPath=/dev/null', 'clone', '--quiet', '--no-hardlinks', '--no-checkout', checkout, snapshot],
          {
            env: isolatedGitEnvironment(env),
            stdio: 'ignore',
            timeout: 5 * 60_000,
          },
        );
        const localExclude = join(checkout, '.git', 'info', 'exclude');
        if (existsSync(localExclude)) {
          const stat = lstatSync(localExclude);
          if (!stat.isFile() || stat.isSymbolicLink())
            throw new CommandError('local Git excludes must be a regular file');
          copyFileSync(localExclude, join(snapshot, '.git', 'info', 'exclude'));
        }
        rejectCheckoutFilters(snapshot, sourceRevision, isolatedGitEnvironment(env));
        git(snapshot, ['checkout', '--detach', sourceRevision], env);
        const sandbox = createImportSandbox(snapshot, env, {
          sandboxBinary: options.sandboxBinary,
          toolchains: options.toolchains,
          corepackCache: options.corepackCache,
          pnpmStore: options.pnpmStore,
          npmCache: options.npmCache,
          protectedRoots: [checkout, ...(options.protectedRoots ?? [])],
        });
        try {
          for (const phase of ['install', 'build'] as const) {
            for (const [index, step] of previous.build[phase].entries()) {
              await runRecipeStep(
                sandbox.binary,
                [
                  'sandbox',
                  '-P',
                  'gamebuilder',
                  '--sandbox-state-disable-network',
                  '-C',
                  snapshot,
                  '--',
                  step.command,
                  ...step.args,
                ],
                snapshot,
                sandbox.env,
                options.stepTimeoutMs ?? 30 * 60_000,
                phase,
                index,
              );
            }
          }
        } finally {
          sandbox.cleanup();
        }
        if (
          git(snapshot, ['rev-parse', 'HEAD'], env) !== sourceRevision ||
          sourceChanged(snapshot, previous.build.artifact, env)
        )
          throw new CommandError('recipe changed the source revision or left uncommitted files');
        const sha256 = artifactDigest(snapshot, previous.build.artifact);
        if (
          git(checkout, ['rev-parse', 'HEAD'], env) !== sourceRevision ||
          sourceChanged(checkout, previous.build.artifact, env) ||
          ignoredInputs(checkout, previous.build.artifact, env).length
        )
          throw new CommandError('checkout changed while the recipe was running');
        copyArtifact(snapshot, checkout, previous.build.artifact);
        if (artifactDigest(checkout, previous.build.artifact) !== sha256)
          throw new CommandError('copied artifact does not match the verified build');
        built = {
          ...building,
          status: 'built',
          fork: { ...building.fork, head: sourceRevision },
          sourceRevision,
          artifact: { path: previous.build.artifact, algorithm: 'sha256-tree-v2', sha256 },
        };
      } finally {
        removePrivateTree(buildRoot);
      }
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
