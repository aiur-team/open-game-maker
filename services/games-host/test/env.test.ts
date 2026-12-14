import { resolve } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { loadGamesHostEnv } from '../src/env.js';

const validEnvironment = {
  OGM_GAMES_PORT: '3400',
  OGM_GAMES_ROOT: './games',
  OGM_APP_ORIGIN: 'https://makeopen.games',
  OGM_API_INTERNAL_URL: 'http://127.0.0.1:4300',
  OGM_ARTIFACT_PROOF_SECRET: 'test-artifact-proof-secret',
};
const defaultWorkerScript = fileURLToPath(new URL('../../../packages/host/dist/game-cache.js', import.meta.url));

describe('games-host environment', () => {
  it('loads the loopback-only service configuration', () => {
    expect(loadGamesHostEnv(validEnvironment)).toEqual({
      appOrigin: 'https://makeopen.games',
      host: '127.0.0.1',
      port: 3400,
      root: resolve('./games'),
      workerScript: defaultWorkerScript,
      releaseGate: false,
      requireGameGrants: true,
      enforceFrameAssetAuth: false,
      audioOutput: true,
      apiInternalUrl: 'http://127.0.0.1:4300',
      artifactProofSecret: 'test-artifact-proof-secret',
    });
    // The iPhone audio hand-off's deploy-free off switch (#1636).
    expect(loadGamesHostEnv({ ...validEnvironment, OGM_GAMES_AUDIO_OUTPUT: 'false' }).audioOutput).toBe(false);
  });

  it('allows a staged deployment without a proof secret', () => {
    const config = loadGamesHostEnv({ ...validEnvironment, OGM_ARTIFACT_PROOF_SECRET: undefined });
    expect(config).toMatchObject({ enforceFrameAssetAuth: false, requireGameGrants: true });
    expect(config.artifactProofSecret).toBeUndefined();
  });

  it.each([undefined, '', 's3cr3t'])(
    'requires a valid proof secret in enforced mode without disclosing it',
    (secret) => {
      try {
        loadGamesHostEnv({
          ...validEnvironment,
          OGM_ENFORCE_FRAME_ASSET_AUTH: 'true',
          OGM_ARTIFACT_PROOF_SECRET: secret,
        });
        throw new Error('expected configuration to fail');
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain('OGM_ARTIFACT_PROOF_SECRET');
        if (secret) expect((error as Error).message).not.toContain(secret);
      }
    },
  );

  it('uses the existing API port when the games environment has no API URL', () => {
    const directory = mkdtempSync(join(tmpdir(), 'games-host-api-'));
    try {
      writeFileSync(join(directory, 'api.env'), 'OGM_API_PORT=4300\nOTHER_SECRET=ignored\nOGM_API_PORT=4310\n');
      expect(
        loadGamesHostEnv({ ...validEnvironment, OGM_API_INTERNAL_URL: '', OGM_ENV_DIR: directory }).apiInternalUrl,
      ).toBe('http://127.0.0.1:4310');
      writeFileSync(join(directory, 'api.env'), 'OGM_API_PORT=invalid\n');
      expect(() => loadGamesHostEnv({ ...validEnvironment, OGM_API_INTERNAL_URL: '', OGM_ENV_DIR: directory })).toThrow(
        'OGM_API_INTERNAL_URL or a valid OGM_API_PORT',
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('requires scoped game grants and rejects an insecure override', () => {
    expect(loadGamesHostEnv({ ...validEnvironment, OGM_REQUIRE_GAME_GRANTS: '1' }).requireGameGrants).toBe(true);
    expect(() => loadGamesHostEnv({ ...validEnvironment, OGM_REQUIRE_GAME_GRANTS: 'false' })).toThrow(
      'OGM_REQUIRE_GAME_GRANTS cannot be disabled on the games host',
    );
  });

  it('turns the artifact release gate on only when asked', () => {
    expect(loadGamesHostEnv({ ...validEnvironment, OGM_ARTIFACT_RELEASE_GATE: '1' }).releaseGate).toBe(true);
    expect(loadGamesHostEnv({ ...validEnvironment, OGM_ARTIFACT_RELEASE_GATE: 'false' }).releaseGate).toBe(false);
  });

  it('resolves an explicit cache worker path', () => {
    expect(loadGamesHostEnv({ ...validEnvironment, OGM_GAMES_SW: './worker.js' }).workerScript).toBe(
      resolve('./worker.js'),
    );
  });

  it('accepts only a loopback API origin for artifact authorization', () => {
    expect(
      loadGamesHostEnv({ ...validEnvironment, OGM_API_INTERNAL_URL: 'http://127.0.0.1:4300' }).apiInternalUrl,
    ).toBe('http://127.0.0.1:4300');
    expect(() => loadGamesHostEnv({ ...validEnvironment, OGM_API_INTERNAL_URL: 'https://example.test' })).toThrow(
      'OGM_API_INTERNAL_URL must be a loopback HTTP origin',
    );
  });

  it('accepts multiple explicit frame ancestors', () => {
    expect(
      loadGamesHostEnv({
        ...validEnvironment,
        OGM_APP_ORIGIN: 'https://makeopen.games http://127.0.0.1:5173',
      }).appOrigin,
    ).toBe('https://makeopen.games http://127.0.0.1:5173');
  });

  it.each(['0', '65536', '3.5', 'port'])('rejects invalid port %s', (port) => {
    expect(() => loadGamesHostEnv({ ...validEnvironment, OGM_GAMES_PORT: port })).toThrow(
      'OGM_GAMES_PORT must be an integer from 1 to 65535',
    );
  });

  it.each(['ftp://example.test', 'https://example.test/path', 'https://example.test; script-src *'])(
    'rejects invalid app origin %s',
    (appOrigin) => {
      expect(() => loadGamesHostEnv({ ...validEnvironment, OGM_APP_ORIGIN: appOrigin })).toThrow(
        'OGM_APP_ORIGIN must contain HTTP(S) origins',
      );
    },
  );
});
