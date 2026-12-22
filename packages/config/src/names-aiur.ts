import type { EnvName } from './names.js';

// The aiur daemon names (names.ts spreads them in place, keeping .env.example order).
export const OGM_AIUR_ENV_NAMES: readonly EnvName[] = [
  { name: 'AIUR_API_URL', unit: 'api', kind: 'url', doc: 'http://127.0.0.1:4001 (platform) or the daemon in question' },
  { name: 'AIUR_API_TOKEN', unit: 'api', kind: 'secret', doc: 'one write token per daemon; never in the sandbox' },
  {
    name: 'OGM_AIUR_ENABLED',
    unit: 'api',
    kind: 'bool',
    doc: 'talk to the aiur daemons (default false until aiur V1; off starts no aiur poller)',
  },
  {
    name: 'OGM_AGENT_ROUTES',
    unit: 'api',
    kind: 'string',
    doc: "models a launcher that follows a ticket's model labels can run while aiur is off: backend[@account][:class],...",
  },
];
