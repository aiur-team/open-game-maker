export const publicApiNames = [
  {
    name: 'OGM_PUBLIC_API_ORIGIN',
    unit: 'api',
    kind: 'url',
    doc: 'direct HTTPS API origin for the public app (optional with OGM_AUTH_COOKIE_DOMAIN)',
  },
  {
    name: 'OGM_AUTH_COOKIE_DOMAIN',
    unit: 'api',
    kind: 'string',
    doc: 'shared cookie domain for the HTTPS app and API (required with OGM_PUBLIC_API_ORIGIN)',
  },
] as const;
