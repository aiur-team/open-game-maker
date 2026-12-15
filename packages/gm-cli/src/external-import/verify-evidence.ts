import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import { CommandError } from '../command.js';
import { git, isolatedGitEnvironment, type Environment } from './checkout.js';
import type { ImportRecipe } from './recipe.js';

export function verifyEvidence(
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

export function verifyRecipeEvidence(checkout: string, revision: string, recipe: ImportRecipe, env: Environment): void {
  const { adapter, licenses } = recipe;
  const adapterEvidence = verifyEvidence(
    checkout,
    revision,
    adapter.evidence.path,
    adapter.evidence.sha256,
    env,
    'adapter evidence',
  );
  try {
    const recorded = JSON.parse(adapterEvidence.toString('utf8')) as Record<string, unknown>;
    if (
      recorded.name !== adapter.name ||
      recorded.version !== adapter.version ||
      recorded.revision !== adapter.revision
    )
      throw new Error('adapter provenance differs');
  } catch {
    throw new CommandError('adapter evidence does not match the pinned adapter name, version and revision');
  }
  for (const license of licenses)
    verifyEvidence(checkout, revision, license.path, license.sha256, env, 'license evidence');
}
