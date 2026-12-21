import { describe, expect, it } from 'vitest';

import { loadApiEnv } from '../src/app/env.js';
import { makeApiEnv } from './env-fixture.js';

describe('makeApiEnv', () => {
  it('derives a complete valid environment from apiEnvSpec', () => {
    expect(() => loadApiEnv(makeApiEnv())).not.toThrow();
  });
});

it('requires a public API listener distinct from the private listener', () => {
  expect(() => loadApiEnv(makeApiEnv({ OGM_API_PORT: '4100', OGM_PUBLIC_API_PORT: '4100' }))).toThrow(
    /OGM_PUBLIC_API_PORT/,
  );
  expect(() => loadApiEnv(makeApiEnv({ OGM_PUBLIC_API_PORT: undefined }))).toThrow(/OGM_PUBLIC_API_PORT/);
});

it('defaults the instance audience to public and validates explicit values', () => {
  expect(loadApiEnv(makeApiEnv())).toMatchObject({ OGM_INSTANCE_AUDIENCE: 'public' });
  expect(loadApiEnv(makeApiEnv({ OGM_INSTANCE_AUDIENCE: 'private' }))).toMatchObject({
    OGM_INSTANCE_AUDIENCE: 'private',
  });
  expect(() => loadApiEnv(makeApiEnv({ OGM_INSTANCE_AUDIENCE: 'local' }))).toThrow(/OGM_INSTANCE_AUDIENCE/);
  expect(() => loadApiEnv(makeApiEnv({ OGM_INSTANCE_AUDIENCE: 'private', OGM_REQUIRE_GAME_GRANTS: 'false' }))).toThrow(
    /OGM_INSTANCE_AUDIENCE.*OGM_REQUIRE_GAME_GRANTS/,
  );
});

it.each([undefined, ''])('requires the artifact proof secret while legacy frame transport is enabled', (secret) => {
  expect(() =>
    loadApiEnv(makeApiEnv({ OGM_ENFORCE_FRAME_ASSET_AUTH: 'false', OGM_ARTIFACT_PROOF_SECRET: secret })),
  ).toThrow(/OGM_ARTIFACT_PROOF_SECRET.*~\/\.config\/ogm\/env\/api\.env/);
  expect(
    loadApiEnv(makeApiEnv({ OGM_ENFORCE_FRAME_ASSET_AUTH: 'false', OGM_ARTIFACT_PROOF_SECRET: 'test-proof-secret' })),
  ).toMatchObject({ OGM_ENFORCE_FRAME_ASSET_AUTH: false, OGM_ARTIFACT_PROOF_SECRET: 'test-proof-secret' });
});

it('accepts only a loopback core daemon URL and leaves missing core settings unset', () => {
  expect(loadApiEnv(makeApiEnv()).AIUR_API_URL).toBeUndefined();
  expect(
    loadApiEnv(makeApiEnv({ AIUR_API_URL: 'http://127.0.0.1:4999', AIUR_API_TOKEN: 'test-token-0123456789' }))
      .AIUR_API_URL,
  ).toBe('http://127.0.0.1:4999');
  expect(() =>
    loadApiEnv(makeApiEnv({ AIUR_API_URL: 'https://example.test', AIUR_API_TOKEN: 'test-token-0123456789' })),
  ).toThrow(/AIUR_API_URL/);
});

it('distinguishes an explicitly configured daily allowance from the built-in default', () => {
  expect(loadApiEnv(makeApiEnv()).defaultDailyAllowanceConfigured).toBe(false);
  expect(loadApiEnv(makeApiEnv({ OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD: '' })).defaultDailyAllowanceConfigured).toBe(
    false,
  );
  expect(
    loadApiEnv(makeApiEnv({ OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD: '5000000' })).defaultDailyAllowanceConfigured,
  ).toBe(true);
});

it('accepts a positive configurable daily New Game limit', () => {
  expect(loadApiEnv(makeApiEnv()).OGM_TESTER_NEW_GAMES_PER_DAY).toBe(1);
  expect(loadApiEnv(makeApiEnv({ OGM_TESTER_NEW_GAMES_PER_DAY: '4' })).OGM_TESTER_NEW_GAMES_PER_DAY).toBe(4);
  expect(() => loadApiEnv(makeApiEnv({ OGM_TESTER_NEW_GAMES_PER_DAY: '0' }))).toThrow(/OGM_TESTER_NEW_GAMES_PER_DAY/);
});

it('requires release-based serving when game release checks are enabled', () => {
  expect(() => loadApiEnv(makeApiEnv({ OGM_GAME_RELEASE_CHECK: 'true' }))).toThrow(/OGM_ARTIFACT_RELEASE_GATE/);
  expect(
    loadApiEnv(
      makeApiEnv({
        OGM_GAME_RELEASE_CHECK: 'true',
        OGM_ARTIFACT_RELEASE_GATE: 'true',
      }),
    ).OGM_GAME_RELEASE_CHECK,
  ).toBe(true);
});

it('listens on loopback by default; a container PORT becomes the public listener', () => {
  expect(loadApiEnv(makeApiEnv({ OGM_API_PORT: '4100', OGM_PUBLIC_API_PORT: '4106' }))).toMatchObject({
    OGM_LISTEN_HOST: '127.0.0.1',
    OGM_PUBLIC_API_PORT: 4106,
  });
  expect(
    loadApiEnv(
      makeApiEnv({ OGM_API_PORT: '4100', OGM_PUBLIC_API_PORT: undefined, PORT: '8080', OGM_LISTEN_HOST: '::' }),
    ),
  ).toMatchObject({ OGM_LISTEN_HOST: '::', OGM_PUBLIC_API_PORT: 8080 });
});
