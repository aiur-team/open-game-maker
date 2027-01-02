/** The providers on Settings > Budget, in the page's order; the page's own copy is apps/web/src/routes/admin/costs/costs.ts. */
export type ProviderId =
  'agents' | 'openrouter' | 'elevenlabs' | 'netlify' | 'railway' | 'images' | 'cloudflare' | 'actions';
export type CostTarget = ProviderId | 'total';
export type CostBasis = 'fixed' | 'reported' | 'estimated';

/**
 * `basis` is what a figure would be, for a provider that has none yet. `suggestedUsd` fills the page's limit field until
 * an admin saves a limit: it alerts nobody and stops nothing.
 */
export const PROVIDERS: readonly {
  id: ProviderId;
  name: string;
  basis: CostBasis;
  billUrl: string | null;
  suggestedUsd: number | null;
}[] = [
  { id: 'agents', name: 'Agent plans', basis: 'fixed', billUrl: null, suggestedUsd: null },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    basis: 'reported',
    billUrl: 'https://openrouter.ai/activity',
    suggestedUsd: 60,
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs voice',
    basis: 'estimated',
    billUrl: 'https://elevenlabs.io/app/subscription',
    suggestedUsd: 40,
  },
  { id: 'netlify', name: 'Netlify', basis: 'reported', billUrl: 'https://app.netlify.com/', suggestedUsd: 25 },
  {
    id: 'railway',
    name: 'Railway',
    basis: 'reported',
    billUrl: 'https://railway.com/workspace/usage',
    suggestedUsd: 30,
  },
  {
    id: 'images',
    name: 'Image generation',
    basis: 'estimated',
    billUrl: 'https://fal.ai/dashboard/billing',
    suggestedUsd: 25,
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare R2 and Workers',
    basis: 'reported',
    billUrl: 'https://dash.cloudflare.com/?to=/:account/billing',
    suggestedUsd: 20,
  },
  {
    id: 'actions',
    name: 'GitHub Actions',
    basis: 'reported',
    billUrl: 'https://github.com/settings/billing',
    suggestedUsd: 15,
  },
];
export const TOTAL = { name: 'All providers', suggestedUsd: 700 } as const;
export const COST_TARGETS = ['total', ...PROVIDERS.map(({ id }) => id)] as readonly CostTarget[];
