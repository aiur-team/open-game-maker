import { realpathSync } from 'node:fs';
import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';
import { StandalonePublishBinding } from '@ogm/contracts/publish-binding';
import { CommandError } from './command.js';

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
