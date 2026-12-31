import { ConfigError, type EnvValues } from '@ogm/config';

export const publishingEnvSpec = {
  OGM_ARTIFACT_RELEASE_GATE: { kind: 'bool', required: false },
  OGM_GAME_RELEASE_CHECK: { kind: 'bool', required: false },
  OGM_REQUIRE_GAME_GRANTS: { kind: 'bool', required: false },
  // For the input check, which inherits it from the API: ops/webkit-server.
  OGM_INPUT_CHECK_WEBKIT: { kind: 'secret', required: false },
  OGM_INSTANCE_AUDIENCE: { kind: 'string', default: 'public' },
  OGM_UPLOAD_MIN_FREE_GB: { kind: 'int', default: '50' },
} as const;

/* The setting of the input check is the studio's alone, so an API in the prod role has none. */
export function validatePublishingEnv(env: Omit<EnvValues<typeof publishingEnvSpec>, 'OGM_INPUT_CHECK_WEBKIT'>): {
  OGM_INSTANCE_AUDIENCE: 'public' | 'private';
} {
  const audience = env.OGM_INSTANCE_AUDIENCE;
  if (audience !== 'public' && audience !== 'private') {
    throw new ConfigError('api', [], [{ name: 'OGM_INSTANCE_AUDIENCE', reason: 'expected public or private' }]);
  }
  if (audience === 'private' && env.OGM_REQUIRE_GAME_GRANTS === false) {
    throw new ConfigError('api', [], [{ name: 'OGM_INSTANCE_AUDIENCE', reason: 'requires OGM_REQUIRE_GAME_GRANTS' }]);
  }
  if (env.OGM_UPLOAD_MIN_FREE_GB < 0) {
    throw new ConfigError('api', [], [{ name: 'OGM_UPLOAD_MIN_FREE_GB', reason: 'must be a non-negative integer' }]);
  }
  if (env.OGM_GAME_RELEASE_CHECK && !env.OGM_ARTIFACT_RELEASE_GATE) {
    throw new ConfigError(
      'api',
      [],
      [{ name: 'OGM_GAME_RELEASE_CHECK', reason: 'requires OGM_ARTIFACT_RELEASE_GATE; backfill and rehearse first' }],
    );
  }
  return { OGM_INSTANCE_AUDIENCE: audience };
}
