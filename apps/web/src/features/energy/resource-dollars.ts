import type { EnergyResource } from '@ogm/contracts/browser';
import { useCapability } from '../../lib/api/capability';
import { useEnergyAdmin } from './api';
import { amount } from './resource-format';

function dollars(resource: EnergyResource | undefined): string | null {
  if (!resource) return null;
  const { left, limit, used } = resource;
  if (left !== null && limit !== null) return `${amount(left, 'usd')} of ${amount(limit, 'usd')} left`;
  if (left !== null) return `${amount(left, 'usd')} left`;
  return used === null ? null : `${amount(used, 'usd')} used`;
}

/**
 * What Gas and OpenRouter amount to in dollars, for admins only (#4035): nobody else asks for the figures. Minerals are
 * subscriptions and ElevenLabs counts characters, so neither has a dollar amount.
 */
export function useResourceDollars(): { gas: string | null; openrouter: string | null } {
  const role = useCapability().data?.platformRole;
  const admin = role === 'admin' || role === 'maintainer';
  const { data } = useEnergyAdmin(admin);
  const resources = admin ? (data?.resources ?? []) : [];
  return {
    gas: dollars(resources.find(({ id }) => id === 'fal/ledger')),
    openrouter: dollars(resources.find(({ provider, unit }) => provider === 'openrouter' && unit === 'usd')),
  };
}
