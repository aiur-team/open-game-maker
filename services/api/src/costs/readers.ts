import type { StudioEnv } from '../app/studio-clients.js';
import { envFileValue } from '../energy/env-file.js';
import { readActions, readCloudflare, readRailway } from './hosts.js';
import { readCdnReport, readElevenLabsInvoice, readFalLedger, readOpenRouterMonth } from './metered.js';
import { type CostReader, jsonRequest } from './reading.js';
import type { ReadProvider } from './store.js';

export type CostsEnv = Pick<
  StudioEnv,
  | 'OGM_COSTS_CLOUDFLARE_TOKEN'
  | 'OGM_ASSET_CDN_R2_ACCOUNT_ID'
  | 'OGM_COSTS_RAILWAY_TOKEN'
  | 'OGM_COSTS_RAILWAY_WORKSPACE_ID'
  | 'OGM_COSTS_GITHUB_TOKEN'
  | 'OGM_COSTS_GITHUB_ACCOUNT'
  | 'OGM_ASSET_CDN_REPORT'
  | 'OGM_FAL_LEDGER'
  | 'OGM_VOICE_ENV_FILE'
  | 'OGM_OPENROUTER_ENV_FILE'
>;

/** One reader per provider that has a bill to read. Without its settings a reader asks nobody and answers `unset`. */
export function hostCostReaders(env: CostsEnv, fetcher?: typeof fetch): Record<ReadProvider, CostReader> {
  // `fetch` is looked up per call, so a test's stub or the boot probe is what answers.
  const getJson = jsonRequest(fetcher ?? ((...request) => fetch(...request)));
  return {
    async openrouter(now) {
      const key = envFileValue(env.OGM_OPENROUTER_ENV_FILE, 'OPENROUTER_API_KEY');
      return key ? readOpenRouterMonth(getJson, key, now) : 'unset';
    },
    async elevenlabs() {
      const key = envFileValue(env.OGM_VOICE_ENV_FILE, 'ELEVENLABS_API_KEY');
      return key ? readElevenLabsInvoice(getJson, key) : 'unset';
    },
    async railway() {
      const { OGM_COSTS_RAILWAY_TOKEN: token, OGM_COSTS_RAILWAY_WORKSPACE_ID: workspace } = env;
      return token && workspace ? readRailway(getJson, token, workspace) : 'unset';
    },
    async images(now) {
      return readFalLedger(env.OGM_FAL_LEDGER, now);
    },
    async cloudflare(now) {
      const { OGM_COSTS_CLOUDFLARE_TOKEN: token, OGM_ASSET_CDN_R2_ACCOUNT_ID: account } = env;
      return token && account ? readCloudflare(getJson, token, account) : readCdnReport(env.OGM_ASSET_CDN_REPORT, now);
    },
    async actions(now) {
      const { OGM_COSTS_GITHUB_TOKEN: token, OGM_COSTS_GITHUB_ACCOUNT: account } = env;
      return token && account ? readActions(getJson, token, account, now) : 'unset';
    },
  };
}
