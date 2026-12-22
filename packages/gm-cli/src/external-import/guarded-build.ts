import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { CommandError } from '../command.js';
import { artifactDigest, copyArtifact } from './artifact.js';
import { rejectCheckoutFilters } from './checkout-filters.js';
import {
  canonicalCheckout,
  git,
  hasSubmodules,
  ignoredInputs,
  isolatedGitEnvironment,
  remoteMatches,
  sourceChanged,
  type Environment,
} from './checkout.js';
import { removePrivateTree } from './cleanup.js';
import { runRecipeStep } from './process.js';
import { parseRecipe, type ImportRecipe } from './recipe.js';
import { createImportSandbox, type SandboxOptions } from './sandbox.js';
import {
  readStandaloneBuildReceipt,
  withStandaloneBuildLock,
  writeStandaloneBuildReceipt,
} from './standalone-build-receipt.js';
import { verifyRecipeEvidence } from './verify-evidence.js';

export type ImportBuildOptions = Partial<Omit<SandboxOptions, 'conformanceBrowserCache'>> & {
  stepTimeoutMs?: number;
  beforeArtifactPromotion?: () => Promise<void>;
};
export type ImportBuildReceipt = {
  sourceRevision: string;
  artifact: { path: string; algorithm: 'sha256-tree-v2'; sha256: string };
};
export type StandaloneImportSource = { repository: string; revision: string };

type BuildSource = { repository: string; revision?: string };

type SourceInputs = {
  checkout: string;
  source: BuildSource;
  recipe: ImportRecipe;
  env: Environment;
};

function daemonFile(path: string): boolean {
  return (
    path === '.aiur' ||
    path === '.aiur/config' ||
    path === '.aiur/prompt.md' ||
    path === '.aiur/hooks' ||
    path.startsWith('.aiur/hooks/')
  );
}

function verifyBuildSource(inputs: SourceInputs, allowArtifact = false, allowDaemonFiles = false): string {
  const { checkout, source, recipe, env } = inputs;
  if (!remoteMatches(checkout, 'origin', source.repository, env))
    throw new CommandError('checkout origin no longer matches the recorded repository');
  const sourceRevision = git(checkout, ['rev-parse', 'HEAD'], env);
  if (source.revision !== undefined && sourceRevision !== source.revision)
    throw new CommandError('checkout HEAD no longer matches the verified candidate');
  git(checkout, ['merge-base', '--is-ancestor', recipe.upstream.revision, sourceRevision], env);
  rejectCheckoutFilters(checkout, sourceRevision, isolatedGitEnvironment(env));
  const artifact = recipe.build.artifact;
  const changed = allowArtifact
    ? sourceChanged(checkout, artifact, env)
    : git(checkout, ['status', '--porcelain', '--untracked-files=all'], env) !== '';
  if (changed) throw new CommandError('checkout has uncommitted or untracked files');
  if (hasSubmodules(checkout, env))
    throw new CommandError('submodules are not supported; use a self-contained source tree');
  if (ignoredInputs(checkout, artifact, env).some((path) => !allowDaemonFiles || !daemonFile(path)))
    throw new CommandError('checkout has ignored files; inspect and remove them before building');
  verifyRecipeEvidence(checkout, sourceRevision, recipe, env);
  return sourceRevision;
}

function standaloneCheckout(path: string, source: StandaloneImportSource, recipe: ImportRecipe): string {
  if (
    !/^[a-f0-9]{40}$/.test(source.revision) ||
    source.repository.toLowerCase() === recipe.upstream.repository.toLowerCase()
  )
    throw new CommandError('a pinned independent import repository is required');
  const checkout = canonicalCheckout(path);
  if (!lstatSync(join(checkout, '.git'), { throwIfNoEntry: false })?.isDirectory())
    throw new CommandError('expected a standalone Git checkout');
  return checkout;
}

/** Recheck the same candidate and exact artifact before advancing from the guarded build. */
export function verifyStandaloneImportBuild(
  checkoutInput: string,
  source: StandaloneImportSource,
  recipeInput: ImportRecipe,
  build: ImportBuildReceipt,
  env: Environment,
  allowDaemonFiles = false,
): void {
  const recipe = parseRecipe(recipeInput);
  const checkout = standaloneCheckout(checkoutInput, source, recipe);
  verifyBuildSource({ checkout, source, recipe, env }, true, allowDaemonFiles);
  if (
    build.sourceRevision !== source.revision ||
    build.artifact.path !== recipe.build.artifact ||
    build.artifact.algorithm !== 'sha256-tree-v2' ||
    artifactDigest(checkout, build.artifact.path) !== build.artifact.sha256
  )
    throw new CommandError('artifact no longer matches the verified build');
}

export async function buildStandaloneImport(
  checkoutInput: string,
  source: StandaloneImportSource,
  recipeInput: ImportRecipe,
  env: Environment,
  options: ImportBuildOptions = {},
): Promise<ImportBuildReceipt> {
  const recipe = parseRecipe(recipeInput);
  const checkout = standaloneCheckout(checkoutInput, source, recipe);
  return withStandaloneBuildLock(checkout, async () => {
    if (lstatSync(join(checkout, recipe.build.artifact), { throwIfNoEntry: false })) {
      const build = readStandaloneBuildReceipt(checkout, source, recipe);
      verifyStandaloneImportBuild(checkout, source, recipe, build, env);
      return build;
    }
    return await buildGuardedImport(checkout, source, recipe, env, options, (build) =>
      writeStandaloneBuildReceipt(checkout, source, recipe, build),
    );
  });
}

/** Copy only the pinned tracked tree, with the same exclude rules used to check the built snapshot. */
export async function withImportSnapshot<T>(
  checkout: string,
  revision: string,
  env: Environment,
  visit: (snapshot: string) => Promise<T>,
): Promise<T> {
  const buildRoot = mkdtempSync(join(dirname(checkout), '.ogm-import-build-'));
  try {
    const snapshot = join(buildRoot, 'checkout');
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', 'clone', '--quiet', '--no-local', '--no-checkout', '--', checkout, snapshot],
      {
        env: isolatedGitEnvironment(env),
        stdio: 'ignore',
        timeout: 5 * 60_000,
      },
    );
    const localExclude = join(checkout, '.git', 'info', 'exclude');
    if (existsSync(localExclude)) {
      const stat = lstatSync(localExclude);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new CommandError('local Git excludes must be a regular file');
      copyFileSync(localExclude, join(snapshot, '.git', 'info', 'exclude'));
    }
    rejectCheckoutFilters(snapshot, revision, isolatedGitEnvironment(env));
    git(snapshot, ['checkout', '--detach', revision], env);
    return await visit(snapshot);
  } finally {
    removePrivateTree(buildRoot);
  }
}

export async function runImportRecipePhase(
  snapshot: string,
  phase: 'install' | 'build',
  steps: ImportRecipe['build']['install'],
  sandbox: ReturnType<typeof createImportSandbox>,
  timeout = 30 * 60_000,
): Promise<void> {
  for (const [index, step] of steps.entries()) {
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
      timeout,
      phase,
      index,
    );
  }
}

export async function buildGuardedImport(
  checkout: string,
  source: BuildSource,
  recipe: ImportRecipe,
  env: Environment,
  options: ImportBuildOptions,
  artifactReady?: (receipt: ImportBuildReceipt) => void,
): Promise<ImportBuildReceipt> {
  const inputs = { checkout, source, recipe, env };
  const sourceRevision = verifyBuildSource(inputs);
  const artifact = recipe.build.artifact;
  if (existsSync(join(checkout, artifact)))
    throw new CommandError('artifact path already exists; remove the old output before building');
  const { sandboxBinary } = options;
  if (!sandboxBinary) throw new CommandError('an installed native sandbox binary is required');
  return withImportSnapshot(checkout, sourceRevision, env, async (snapshot) => {
    const sandbox = createImportSandbox(snapshot, env, {
      ...options,
      sandboxBinary,
      protectedRoots: [checkout, ...(options.protectedRoots ?? [])],
    });
    try {
      for (const phase of ['install', 'build'] as const)
        await runImportRecipePhase(snapshot, phase, recipe.build[phase], sandbox, options.stepTimeoutMs);
    } finally {
      sandbox.cleanup();
    }
    if (git(snapshot, ['rev-parse', 'HEAD'], env) !== sourceRevision || sourceChanged(snapshot, artifact, env))
      throw new CommandError('recipe changed the source revision or left uncommitted files');
    const sha256 = artifactDigest(snapshot, artifact);
    if (options.beforeArtifactPromotion) await options.beforeArtifactPromotion();
    try {
      verifyBuildSource({ ...inputs, source: { ...source, revision: sourceRevision } }, true);
    } catch {
      throw new CommandError('checkout changed while the recipe was running');
    }
    const receipt: ImportBuildReceipt = {
      sourceRevision,
      artifact: { path: artifact, algorithm: 'sha256-tree-v2', sha256 },
    };
    artifactReady?.(receipt);
    copyArtifact(snapshot, checkout, artifact);
    if (artifactDigest(checkout, artifact) !== sha256)
      throw new CommandError('copied artifact does not match the verified build');
    return receipt;
  });
}
