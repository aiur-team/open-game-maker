import type { EnvName } from './names.js';

export const OGM_WEB_ORIGIN_ENV_NAMES: readonly EnvName[] = [
  {
    name: 'OGM_GAMES_STAGING_ORIGIN',
    unit: 'games',
    kind: 'url',
    doc: 'https://games-staging.<domain>, staging game frames through the Cloudflare Tunnel (optional)',
  },
  {
    name: 'OGM_PUBLIC_APP_ORIGIN',
    unit: 'web',
    kind: 'url',
    doc: 'the one app origin; every OGM_APP_ORIGIN must list it',
  },
  {
    name: 'OGM_APP_ALIAS_ORIGINS',
    unit: 'web',
    kind: 'string',
    doc: 'other app domains (space-separated); deploy.sh 301s each to OGM_PUBLIC_APP_ORIGIN',
  },
  {
    name: 'OGM_WEB_PREVIEW_PORT',
    unit: 'web',
    kind: 'int',
    doc: 'local port of the internal app preview (optional; ops/bin/ogm-web-preview, mounted on 8444)',
  },
  {
    name: 'OGM_WEB_PREVIEW_ORIGIN',
    unit: 'web',
    kind: 'url',
    doc: 'https://<tailnet-host>:8444, the internal app preview (optional)',
  },
  {
    name: 'OGM_WEB_PREVIEW_TUNNEL_ORIGIN',
    unit: 'web',
    kind: 'url',
    doc: 'https://preview.<domain>, the preview through the Cloudflare Tunnel (optional; ops/bin/ogm-tunnel)',
  },
  {
    name: 'OGM_CLOUDFLARE_ACCOUNT_ID',
    unit: 'web',
    kind: 'string',
    doc: 'Cloudflare account that ogm-app-deploy uploads the public app to',
  },
  {
    name: 'VITE_GAMES_CDN_ORIGIN',
    unit: 'web',
    kind: 'url',
    doc: 'games Worker that serves published games to the Cloudflare app; empty keeps them on VITE_GAMES_ORIGIN',
  },
  {
    name: 'VITE_SITE_ORIGIN',
    unit: 'web',
    kind: 'url',
    doc: "the public site's https origin, whose /agent address Settings shows; empty shows the app's own /agent.md",
  },
];
