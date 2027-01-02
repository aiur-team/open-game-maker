import type { EnvName } from './names.js';

// Internal tokens, job tokens and sign-in settings (names.ts spreads them in place, keeping .env.example order).
export const OGM_AUTH_ENV_NAMES: readonly EnvName[] = [
  {
    name: 'OGM_REPOSITORY_CREATE_TOKEN',
    unit: 'commit',
    kind: 'secret',
    doc: "a personal account's token that creates new games' repositories; unset for an organization",
  },
  {
    name: 'OGM_INTERNAL_TOKEN',
    unit: 'shared',
    kind: 'secret',
    prod: true,
    doc: 'service -> API bearer (X-Ogm-Service names the caller)',
  },
  {
    name: 'OGM_ARTIFACT_PROOF_SECRET',
    unit: 'api',
    kind: 'secret',
    prod: true,
    doc: 'shared API and games-host key for authenticated asset requests',
  },
  {
    name: 'OGM_CREATOR_NAMES',
    unit: 'api',
    kind: 'string',
    doc: 'display names that node services/api/dist/operator/set-creators.js writes, as JSON: {"accounts":{"id":"name"},"games":{"id":"name"}} (optional, #4904)',
  },
  {
    name: 'OGM_AGENT_TOKEN',
    unit: 'gm',
    // Not a `secret`: ogm-env-init makes up a value for those, and any value here stands in for the computer's sign-in.
    kind: 'string',
    doc: 'the sign-in of a cloud agent, from gm login --for-cloud; goes with OGM_APP_ORIGIN (optional)',
  },
  { name: 'OGM_ASSET_WATCH_TOKEN', unit: 'api', kind: 'secret', doc: 'scoped asset watcher credential' },
  { name: 'OGM_JOB_TOKEN_SECRET', unit: 'api', kind: 'secret', prod: true, doc: 'HMAC key for gmj1 job tokens' },
  {
    name: 'OGM_ALLOWED_EMAILS',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'first-start seed of the allow list; makers (optional)',
  },
  {
    name: 'OGM_MAINTAINER_EMAILS',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'first-start seed of the allow list as admins, and the break-glass role (optional)',
  },
  {
    name: 'GOOGLE_CLIENT_ID',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'Google OAuth client id (optional; Google off when unset)',
  },
  {
    name: 'GOOGLE_CLIENT_SECRET',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'Google OAuth client secret (optional)',
  },
  {
    name: 'SMTP_URL',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'smtp(s)://user:pass@host:port (optional; admin inbox when unset)',
  },
  {
    name: 'SMTP_FROM',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'From address for mail (optional; needed with RESEND_API_KEY)',
  },
  {
    name: 'RESEND_API_KEY',
    unit: 'api',
    // Not a `secret`: ogm-env-init makes up a value for those, and any value turns this sender on.
    kind: 'string',
    prod: true,
    doc: 'sends mail over HTTPS with Resend instead of SMTP_URL, for a host that blocks SMTP (optional)',
  },
  {
    name: 'OGM_QA_EMAILS',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'Addresses whose mail stays in the admin inbox and whose wins never unblock tickets (optional)',
  },
  {
    name: 'OGM_PREVIEW_ORIGINS',
    unit: 'api',
    kind: 'string',
    doc: 'internal app preview origins (space-separated) that may sign in (optional)',
  },
];
