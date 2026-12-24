import type { EnvName } from './names.js';

export const OGM_ASSET_ENV_NAMES: readonly EnvName[] = [
  { name: 'OGM_ASSETS_ROOT', unit: 'shared', kind: 'path', doc: 'assets-local library root for gm and intake' },
  {
    name: 'OGM_ASSET_CDN_DIR',
    unit: 'api',
    kind: 'path',
    doc: 'optional filesystem CDN store: publish uploads and HEAD-verifies referenced objects there',
  },
  {
    name: 'OGM_ASSET_CDN_R2_ACCOUNT_ID',
    unit: 'api',
    kind: 'string',
    doc: 'Cloudflare account id of the R2 CDN store',
  },
  { name: 'OGM_ASSET_CDN_R2_BUCKET', unit: 'api', kind: 'string', doc: 'R2 bucket that holds the CDN objects' },
  { name: 'OGM_ASSET_CDN_R2_ACCESS_KEY_ID', unit: 'api', kind: 'string', doc: 'R2 API token access key id' },
  { name: 'OGM_ASSET_CDN_R2_SECRET_ACCESS_KEY', unit: 'api', kind: 'secret', doc: 'R2 API token secret access key' },
  {
    name: 'OGM_ASSET_CDN_ATTENTION',
    unit: 'api',
    kind: 'path',
    doc: 'optional file that gets a line for each build whose CDN upload has to be repeated',
  },
  {
    name: 'OGM_MEMBER_GAMES',
    unit: 'api',
    kind: 'string',
    doc: 'optional ids of private games every signed-in account may play, as if granted; they stay private and unlisted',
  },
  {
    name: 'OGM_ASSET_CDN_PRIVATE_GAMES',
    unit: 'api',
    kind: 'string',
    doc: 'optional ids of private games whose invited players may get them from the CDN; other private games stay here',
  },
  {
    name: 'OGM_ASSET_CDN_R2_ANALYTICS_TOKEN',
    unit: 'asset-cdn',
    kind: 'secret',
    doc: 'optional Account Analytics Read token for hourly R2 usage reports',
  },
  { name: 'OGM_PUBLISH_STAGED_ASSETS', unit: 'gm', kind: 'path', doc: 'partial asset root for a publish build' },
  {
    name: 'OGM_FORK_ASSET_HISTORY_DIR',
    unit: 'gm',
    kind: 'path',
    doc: 'private persistent backup directory for fork builds',
  },
];
