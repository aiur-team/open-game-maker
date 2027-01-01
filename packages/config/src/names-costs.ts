import type { EnvName } from './names.js';

/** Read-only billing keys for Admin > Resources (#3721). All optional: without one, that provider has no reading. */
export const OGM_COSTS_ENV_NAMES: readonly EnvName[] = [
  {
    name: 'OGM_COSTS_CLOUDFLARE_TOKEN',
    unit: 'api',
    kind: 'secret',
    doc: 'optional Cloudflare API token with Billing Read only, for the account in OGM_ASSET_CDN_R2_ACCOUNT_ID',
  },
  {
    name: 'OGM_COSTS_RAILWAY_TOKEN',
    unit: 'api',
    kind: 'secret',
    doc: 'leave empty: Railway has no read-only token, so its line keeps No reading',
  },
  {
    name: 'OGM_COSTS_RAILWAY_WORKSPACE_ID',
    unit: 'api',
    kind: 'string',
    doc: 'id of the Railway workspace whose bill is read',
  },
  {
    name: 'OGM_COSTS_GITHUB_TOKEN',
    unit: 'api',
    kind: 'secret',
    doc: 'optional GitHub token for the Actions bill: organization Administration read, or Plan read for a user account',
  },
  {
    name: 'OGM_COSTS_GITHUB_ACCOUNT',
    unit: 'api',
    kind: 'string',
    doc: 'whose Actions bill is read: orgs/<organization> or users/<user>',
  },
  {
    name: 'OGM_COST_STOPS_FILE',
    unit: 'shared',
    kind: 'path',
    doc: "the paid services an admin stopped, written by the API for this host's deploy scripts, image broker and worker launcher",
  },
  {
    name: 'OGM_AGENT_RULES_FILE',
    unit: 'shared',
    kind: 'path',
    doc: "how new tasks get their agent, written by the API for this host's worker launcher",
  },
  {
    name: 'OGM_ASSET_CDN_REPORT',
    unit: 'api',
    kind: 'path',
    doc: 'R2 cost estimate that the hourly CDN report writes (default ~/.local/share/ogm/asset-cdn-report.json)',
  },
];
