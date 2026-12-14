import { CORE_RELEASE_SET_PATH, type CoreReleaseSet, type VerifiedRegistryBump } from '@ogm/core-release';

import { bumpInstance, type RunCommand } from './bump.js';
import type { CommitIdentity, InstanceGitHub, PullRequestRef } from './github.js';
import { branchFor, readCorePin, readStandalonePin, shortSha, VENDOR_PIN_PATH } from './pin.js';
import type { StandaloneBump } from './standalone.js';

const BRANCH_PREFIX = 'core-bump/';

export type Outcome =
  | { readonly repo: string; readonly action: 'current'; readonly pin: string }
  | { readonly repo: string; readonly action: 'pull-open'; readonly url: string }
  | { readonly repo: string; readonly action: 'no-pin'; readonly detail: string }
  | { readonly repo: string; readonly action: 'no-script' }
  | { readonly repo: string; readonly action: 'no-change'; readonly pin: string }
  | {
      readonly repo: string;
      readonly action: 'opened';
      readonly pin: string;
      readonly branch: string;
      readonly url: string;
    }
  | { readonly repo: string; readonly action: 'error'; readonly message: string };

export type PassInput = {
  readonly repos: readonly string[];
  readonly coreRepo: string;
  readonly coreBranch: string;
  readonly targetSha: string;
  readonly workRoot: string;
  readonly github: InstanceGitHub;
  readonly run: RunCommand;
  readonly selectRegistryRelease?: (set: CoreReleaseSet) => Promise<VerifiedRegistryBump>;
};

function pullTitle(targetSha: string): string {
  return `Bump Game Maker core to ${shortSha(targetSha)}`;
}

export function pullBody(input: {
  repo: string;
  coreRepo: string;
  coreBranch: string;
  targetSha: string;
  pinned: string;
  mode?: StandaloneBump['mode'];
}): string {
  const details =
    input.mode === 'registry'
      ? [
          `This branch bumps the standalone pin in \`${CORE_RELEASE_SET_PATH}\` from ${shortSha(input.pinned)} to ${shortSha(input.targetSha)}.`,
          'The selected registry release is complete and the package aliases and lockfile integrities have been verified together.',
        ]
      : [
          `This branch is \`scripts/bump-core.sh\` from ${input.repo} run at that commit: it moves the vendored core pin in`,
          `\`${VENDOR_PIN_PATH}\` from ${shortSha(input.pinned)} to ${shortSha(input.targetSha)}.`,
        ];
  return [
    `Core source is \`${input.coreRepo}\` (\`${input.coreBranch}\`). The target commit is ${input.targetSha}.`,
    '',
    ...details,
    '',
    'The checks on this pull request gate the merge. The host job opens it and never merges it.',
    '',
    '## Prototype review',
    'none: core bump',
  ].join('\n');
}

async function bumpOne(input: PassInput, repo: string, identity: CommitIdentity): Promise<Outcome> {
  const base = await input.github.defaultBranch(repo);
  const text = await input.github.readFile(repo, VENDOR_PIN_PATH, base);
  const root = (await input.github.readFile(repo, 'gm.manifest.json', base)) !== null;
  let pinned: string;
  let targetSha = input.targetSha.toLowerCase();
  let standalone: StandaloneBump | undefined;
  if (root) {
    const registry = await input.github.readFile(repo, CORE_RELEASE_SET_PATH, base);
    if (text === null && registry === null)
      return { repo, action: 'no-pin', detail: `${repo} has no standalone core pin` };
    const pin = readStandalonePin(text, registry);
    if (pin.mode === 'vendor') {
      pinned = pin.sha;
      standalone = pin;
    } else {
      if (!input.selectRegistryRelease)
        throw new Error('verified standalone registry release selection is unavailable');
      const verified = await input.selectRegistryRelease(pin.set);
      pinned = pin.set.sha;
      targetSha = verified.target.sha;
      standalone = { ...pin, verified };
    }
  } else {
    if (text === null) return { repo, action: 'no-pin', detail: `${VENDOR_PIN_PATH} is not in ${repo} yet` };
    const read = readCorePin(text);
    if (!read.ok) return { repo, action: 'no-pin', detail: read.reason };
    pinned = read.pin.sha;
  }
  if (pinned === targetSha) return { repo, action: 'current', pin: pinned };

  const open: PullRequestRef | null = await input.github.openPullWithPrefix(repo, BRANCH_PREFIX);
  if (open !== null) return { repo, action: 'pull-open', url: open.url };

  const bumped = await bumpInstance({
    repo,
    base,
    targetSha,
    workRoot: input.workRoot,
    token: await input.github.installationToken(),
    identity,
    run: input.run,
    standalone,
  });

  if (bumped.status === 'no-script') return { repo, action: 'no-script' };
  if (bumped.status === 'no-change') return { repo, action: 'no-change', pin: bumped.pin };

  const pull = await input.github.createPull({
    repo,
    head: bumped.branch,
    base,
    title: pullTitle(targetSha),
    body: pullBody({
      repo,
      coreRepo: input.coreRepo,
      coreBranch: input.coreBranch,
      targetSha,
      pinned,
      mode: standalone?.mode,
    }),
  });

  return { repo, action: 'opened', pin: bumped.pin, branch: bumped.branch, url: pull.url };
}

/**
 * One pass over the instance repositories. Every repository is checked even when one of them fails, so a
 * broken instance does not hold the others back.
 */
export async function runPass(input: PassInput): Promise<Outcome[]> {
  const identity = await input.github.botIdentity();
  const outcomes: Outcome[] = [];
  for (const repo of input.repos) {
    try {
      outcomes.push(await bumpOne(input, repo, identity));
    } catch (error) {
      outcomes.push({ repo, action: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }
  return outcomes;
}

export function failed(outcomes: readonly Outcome[]): boolean {
  return outcomes.some((outcome) => outcome.action === 'error');
}

export function branchName(targetSha: string): string {
  return branchFor(targetSha);
}
