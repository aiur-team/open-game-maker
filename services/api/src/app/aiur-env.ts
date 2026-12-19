export const aiurEnvSpec = {
  AIUR_API_URL: { kind: 'url', required: false },
  AIUR_API_TOKEN: { kind: 'secret', required: false },
  // Off (the default) until aiur V1: no aiur client, no aiur poller, and aiur-only routes answer `source: "off"`.
  OGM_AIUR_ENABLED: { kind: 'bool', default: 'false' },
} as const;
