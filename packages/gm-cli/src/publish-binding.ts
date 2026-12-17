import { realpathSync } from 'node:fs';
import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';
import { StandalonePublishBinding } from '@ogm/contracts/publish-binding';
import { CommandError } from './command.js';

export function assertForwardStandalonePublish(
  candidate: string,
  facts: { servingBuildSha: string | null; previousBuildSha: string | null },
  git: (args: string[]) => { ok: boolean },
): void {
  const containsCandidate = (existing: string | null) =>
    !!existing && /^[0-9a-f]{40}$/u.test(existing) && git(['merge-base', '--is-ancestor', candidate, existing]).ok;
  if (
    containsCandidate(facts.servingBuildSha) ||
    (facts.previousBuildSha !== candidate && containsCandidate(facts.previousBuildSha))
  )
    throw new CommandError('standalone merge is already serving or older than a registered build');
}

export function checkPublishBinding(
  encoded: string,
  facts: {
    gameId: string;
    publishBindingVersion: number | null;
    slug: string;
    repoPath: string;
    checkout: string;
    daemonPort: number | null;
    repoVisibility: 'public' | 'private';
    repo: { owner: string; name: string };
  },
  checkout: string,
  origin: string,
): StandalonePublishBinding {
  let binding: StandalonePublishBinding;
  try {
    binding = StandalonePublishBinding.parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
    if (
      facts.publishBindingVersion !== 1 ||
      binding.gameId !== facts.gameId ||
      binding.slug !== facts.slug ||
      binding.repoPath !== facts.repoPath ||
      binding.repo.toLowerCase() !== `${facts.repo.owner}/${facts.repo.name}`.toLowerCase() ||
      binding.repoVisibility !== facts.repoVisibility ||
      binding.repo.toLowerCase() !== githubCheckoutRepository(origin) ||
      binding.daemonPort !== facts.daemonPort ||
      binding.checkout !== realpathSync(checkout) ||
      binding.checkout !== realpathSync(facts.checkout)
    )
      throw new Error();
  } catch {
    throw new CommandError('standalone publish binding does not match the registered game and checkout');
  }
  return binding;
}
