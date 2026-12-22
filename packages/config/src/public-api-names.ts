export const publicApiNames = [
  {
    name: 'OGM_PUBLIC_API_ORIGIN',
    unit: 'api',
    kind: 'url',
    prod: true,
    doc: 'direct HTTPS API origin for the public app (optional with OGM_AUTH_COOKIE_DOMAIN)',
  },
  {
    name: 'OGM_AUTH_COOKIE_DOMAIN',
    unit: 'api',
    kind: 'string',
    prod: true,
    doc: 'shared cookie domain for the HTTPS app and API (required with OGM_PUBLIC_API_ORIGIN)',
  },
  {
    name: 'OGM_PUBLIC_ASSET_ORIGIN',
    unit: 'api',
    kind: 'url',
    prod: true,
    doc: 'asset origin the proxied public app reads game bytes, media and blobs from (same as VITE_ASSET_ORIGIN)',
  },
  {
    name: 'OGM_ROOMS_PUBLIC_URL',
    unit: 'api',
    kind: 'url',
    doc: 'rooms URL clients connect to, e.g. the Railway rooms domain (unset: <OGM_PUBLIC_ORIGIN>/ws/rooms via Funnel)',
  },
] as const;
