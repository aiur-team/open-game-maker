import type { EnvName } from './names.js';

export const OGM_ASSET_ENV_NAMES: readonly EnvName[] = [
  { name: 'OGM_ASSETS_ROOT', unit: 'shared', kind: 'path', doc: 'assets-local library root for gm and intake' },
  {
    name: 'OGM_ASSET_CDN_DIR',
    unit: 'api',
    kind: 'path',
    doc: 'optional filesystem CDN store: publish uploads and HEAD-verifies referenced objects there',
  },
  { name: 'OGM_PUBLISH_STAGED_ASSETS', unit: 'gm', kind: 'path', doc: 'partial asset root for a publish build' },
  {
    name: 'OGM_FORK_ASSET_HISTORY_DIR',
    unit: 'gm',
    kind: 'path',
    doc: 'private persistent backup directory for fork builds',
  },
];
