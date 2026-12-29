import type { EnvName } from './names.js';

// The names that open OGM_ENV_NAMES (names.ts spreads them first, keeping .env.example order).
export const OGM_API_ENV_NAMES: readonly EnvName[] = [
  { name: 'OGM_API_PORT', unit: 'api', kind: 'port', doc: 'loopback port of the API' },
  { name: 'OGM_PUBLIC_API_PORT', unit: 'api', kind: 'port', doc: 'loopback port for public API ingress' },
  {
    name: 'OGM_LISTEN_HOST',
    unit: 'shared',
    kind: 'string',
    doc: 'address the api and rooms listen on (default 127.0.0.1; containers set :: for private networking)',
  },
  {
    name: 'OGM_API_ROLE',
    unit: 'api',
    kind: 'string',
    doc: 'studio (default) or prod (player routes only)',
  },
  {
    name: 'OGM_PROMOTION_TOKEN',
    unit: 'api',
    kind: 'secret',
    prod: true,
    doc: 'bearer token for studio to prod game promotion (unset: promotion is off)',
  },
  {
    name: 'OGM_INPUT_CHECK_PUBLIC_KEY',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: "the studio's public key, from `gm qa inputs --exceptions` (unset: prod takes no new game version)",
  },
  {
    name: 'OGM_PROD_API_URL',
    unit: 'api',
    kind: 'url',
    doc: 'the prod API base URL the studio calls (unset: no promotion or sync)',
  },
  { name: 'OGM_CREATOR_JOB_LIMIT', unit: 'api', kind: 'int', doc: 'maximum in-flight jobs per creator (default 1)' },
  {
    name: 'OGM_TESTER_NEW_GAMES_PER_DAY',
    unit: 'api',
    kind: 'int',
    doc: 'maximum new games per tester per local day (default 1)',
  },
  { name: 'OGM_GAME_CONVERSATION', unit: 'api', kind: 'string', doc: 'game chats answer when on (default off)' },
  {
    name: 'OGM_EXECUTOR_INBOX',
    unit: 'api',
    kind: 'string',
    doc: 'file the aiur-off Executor thread appends handed-off messages to (unset: none)',
  },
  {
    name: 'OGM_GAME_CONVERSATION_BACKENDS',
    unit: 'api',
    kind: 'string',
    doc: 'chat answer CLIs in order, kind[:login home] (default claude,codex)',
  },
  {
    name: 'OGM_GAME_CONVERSATION_DAILY_TURNS',
    unit: 'api',
    kind: 'int',
    doc: 'answered chat turns per user per 24 hours, except the instance owner and admins (default 200)',
  },
  {
    name: 'OGM_GAME_CONVERSATION_CHANGES',
    unit: 'api',
    kind: 'string',
    doc: "the editor's chat changes declared settings at once when on (default off)",
  },
  { name: 'OGM_WORK_RUNNER', unit: 'api', kind: 'string', doc: 'github (label queue, default) or aiur dispatch' },
  {
    name: 'OGM_REVIEW_CARDS_DIR',
    unit: 'api',
    kind: 'path',
    doc: "the relay's review card folders (<dir>/<round>/card.json); the owner's Reviews screen shows them",
  },
  {
    name: 'OGM_RUN_LOGS_DIR',
    unit: 'api',
    kind: 'path',
    doc: "the worker launcher's per-ticket folder: task chat history, worker stills, stopping a cancelled task's worker, starting new work at once and worker start times (unset: none)",
  },
  {
    name: 'OGM_IDENTITY_SOURCE',
    unit: 'api',
    kind: 'string',
    doc: 'prod: the studio pulls accounts and grants from prod and refuses local writes to them (unset: local)',
  },
  {
    name: 'OGM_PLAY_TOKEN_SECRET',
    unit: 'api',
    kind: 'secret',
    prod: true,
    doc: 'HMAC key (32+ bytes) for CDN play tokens; the games Worker holds the same value as PLAY_TOKEN_SECRET',
  },
  {
    name: 'OGM_GAMES_CDN_ORIGIN',
    unit: 'api',
    kind: 'url',
    doc: "studio: the games Worker, which serves the pictures and trailers of the games list (unset: this host's games origin)",
  },
  {
    name: 'OGM_NEW_GAME_OWN_REPOSITORY',
    unit: 'api',
    kind: 'bool',
    doc: 'New Game makes a private repository for each new game (default false: a folder in the instance repository)',
  },
];
