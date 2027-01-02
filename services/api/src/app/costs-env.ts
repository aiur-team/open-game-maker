import { homedir } from 'node:os';
import { join } from 'node:path';

/** Where Energy and Settings > Budget read what is spent. */
export const costsEnvSpec = {
  // The host-wide fal ledger that skills/gm-sprite-forge/scripts/fal3d.py books every call in (#1217).
  OGM_FAL_LEDGER: { kind: 'path', default: join(homedir(), '.local', 'share', 'ogm', 'fal-ledger.json') },
  // One line per production Netlify deploy, appended by apps/web/tools/deploy.sh; Energy counts its credits.
  OGM_NETLIFY_DEPLOY_LOG: { kind: 'path', default: join(homedir(), '.local', 'share', 'ogm', 'netlify-deploys.log') },
  OGM_VOICE_ENV_FILE: { kind: 'path', default: join(homedir(), '.config', 'ogm', 'env', 'voice-host.env') },
  OGM_OPENROUTER_ENV_FILE: { kind: 'path', default: join(homedir(), '.aiur', '.env') },
  // Read-only billing keys (#3721), all optional: without one, that provider has no reading.
  OGM_COSTS_CLOUDFLARE_TOKEN: { kind: 'secret', required: false },
  OGM_ASSET_CDN_R2_ACCOUNT_ID: { kind: 'string', required: false },
  OGM_COSTS_RAILWAY_TOKEN: { kind: 'secret', required: false },
  OGM_COSTS_RAILWAY_WORKSPACE_ID: { kind: 'string', required: false },
  OGM_COSTS_GITHUB_TOKEN: { kind: 'secret', required: false },
  OGM_COSTS_GITHUB_ACCOUNT: { kind: 'string', required: false },
  // What an admin stopped, for this host's scripts (#3721): deploys, the image broker, the fal client, the launcher.
  OGM_COST_STOPS_FILE: { kind: 'path', default: join(homedir(), '.local', 'share', 'ogm', 'cost-stops.json') },
  // How new tasks get their agent, for the worker launcher (#5123).
  OGM_AGENT_RULES_FILE: { kind: 'path', default: join(homedir(), '.local', 'share', 'ogm', 'agent-rules.json') },
  OGM_ASSET_CDN_REPORT: {
    kind: 'path',
    default: join(homedir(), '.local', 'share', 'ogm', 'asset-cdn-report.json'),
  },
} as const;
