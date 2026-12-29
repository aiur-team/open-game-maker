import { ConfigError, type EnvValues } from '@ogm/config';

/** Identity between production and the studio: accounts copied over (#3322) and requests passed on (#4734). */
export const identityEnvSpec = {
  OGM_PROMOTION_TOKEN: { kind: 'secret', required: false },
  OGM_PROD_API_URL: { kind: 'url', required: false },
  OGM_STUDIO_API_URL: { kind: 'url', required: false },
  OGM_STUDIO_STATEMENT_KEY: { kind: 'secret', required: false },
  OGM_IDENTITY_SOURCE: { kind: 'string', required: false },
} as const;

type IdentityEnv = EnvValues<typeof identityEnvSpec>;

export const identitySyncConfig = (env: IdentityEnv) => ({
  promotionToken: env.OGM_PROMOTION_TOKEN,
  prodApiUrl: env.OGM_PROD_API_URL,
  studioApiUrl: env.OGM_STUDIO_API_URL,
  studioStatementKey: env.OGM_STUDIO_STATEMENT_KEY,
  identitySource: env.OGM_IDENTITY_SOURCE,
});

export function validateIdentityEnv(env: IdentityEnv): void {
  if (env.OGM_STUDIO_STATEMENT_KEY !== undefined && Buffer.byteLength(env.OGM_STUDIO_STATEMENT_KEY) < 32)
    throw new ConfigError('api', [], [{ name: 'OGM_STUDIO_STATEMENT_KEY', reason: 'shorter than 32 bytes' }]);
  if (env.OGM_STUDIO_API_URL === undefined) return;
  // Statements of who asks go over this address, so it is never plain http outside this machine.
  const { protocol, hostname } = new URL(env.OGM_STUDIO_API_URL);
  if (protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(hostname))
    throw new ConfigError('api', [], [{ name: 'OGM_STUDIO_API_URL', reason: 'must be https' }]);
}
