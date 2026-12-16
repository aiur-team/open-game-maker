import type { EnvName } from './names.js';

export const OGM_QA_ENV_NAMES: readonly EnvName[] = [
  {
    name: 'OGM_QA_INSTANCE_REPO',
    unit: 'api',
    kind: 'string',
    doc: 'separate owner/repository for games created by the QA account',
  },
  {
    name: 'OGM_QA_AIUR_RELEASE_DIR',
    unit: 'api',
    kind: 'path',
    doc: 'development Aiur release used only by the isolated review-daemon check',
  },
  {
    name: 'OGM_QA_ACCOUNT_DOMAIN',
    unit: 'gm',
    kind: 'string',
    doc: 'canonical email domain of the fixed multiplayer QA accounts',
  },
  {
    name: 'OGM_QA_MAKER_STORAGE_STATE',
    unit: 'gm',
    kind: 'path',
    doc: 'private Playwright storage state for the fixed multiplayer QA maker',
  },
  {
    name: 'OGM_QA_PLAYER_STORAGE_STATE',
    unit: 'gm',
    kind: 'path',
    doc: 'private Playwright storage state for the fixed multiplayer QA player',
  },
];
