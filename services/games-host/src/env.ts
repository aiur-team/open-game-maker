import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { cwd, env as processEnvironment } from 'node:process';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';

export const GAMES_HOST = '127.0.0.1' as const;
const DEFAULT_WORKER_SCRIPT = fileURLToPath(new URL('../../../packages/host/dist/game-cache.js', import.meta.url));

export interface GamesHostEnv {
  appOrigin: string;
  host: typeof GAMES_HOST;
  port: number;
  root: string;
  workerScript: string;
  apiInternalUrl?: string;
  releaseGate: boolean;
  requireGameGrants: boolean;
  enforceFrameAssetAuth: boolean;
  audioOutput: boolean;
  gamesOrigin?: string;
  artifactProofSecret?: string;
}

export function loadGamesHostEnv(environment: NodeJS.ProcessEnv = processEnvironment): GamesHostEnv {
  const {
    OGM_GAMES_SW: configuredWorkerScript,
    OGM_API_INTERNAL_URL: configuredApiInternalUrl,
    OGM_ARTIFACT_RELEASE_GATE: releaseGate,
    OGM_REQUIRE_GAME_GRANTS: requireGameGrants,
    OGM_ENFORCE_FRAME_ASSET_AUTH: enforceFrameAssetAuth,
    OGM_GAMES_AUDIO_OUTPUT: audioOutput,
    OGM_GAMES_ORIGIN: configuredGamesOrigin,
    OGM_ARTIFACT_PROOF_SECRET: artifactProofSecret,
  } = loadEnv(
    'games',
    {
      OGM_GAMES_SW: { kind: 'path', required: false },
      OGM_API_INTERNAL_URL: { kind: 'string', required: false },
      OGM_ARTIFACT_RELEASE_GATE: { kind: 'bool', required: false },
      OGM_REQUIRE_GAME_GRANTS: { kind: 'bool', required: false },
      OGM_ENFORCE_FRAME_ASSET_AUTH: { kind: 'bool', default: 'false' },
      OGM_GAMES_AUDIO_OUTPUT: { kind: 'bool', required: false },
      OGM_GAMES_ORIGIN: { kind: 'string', required: false },
      OGM_ARTIFACT_PROOF_SECRET: { kind: 'secret', required: false },
    },
    environment,
  );
  const apiInternalUrl = configuredApiInternalUrl ?? localApiOrigin(environment);
  const host = environment.OGM_GAMES_BIND ?? GAMES_HOST;
  if (requireGameGrants === false) {
    throw new Error('OGM_REQUIRE_GAME_GRANTS cannot be disabled on the games host');
  }
  if (enforceFrameAssetAuth && !artifactProofSecret) {
    throw new Error('OGM_ARTIFACT_PROOF_SECRET is required when OGM_ENFORCE_FRAME_ASSET_AUTH is enabled');
  }
  if (apiInternalUrl) {
    const parsed = new URL(apiInternalUrl);
    if (
      parsed.protocol !== 'http:' ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password
    )
      throw new Error('OGM_API_INTERNAL_URL must be a loopback HTTP origin');
  }
  if (!apiInternalUrl) throw new Error('OGM_API_INTERNAL_URL or a valid OGM_API_PORT in api.env is required');
  if (host !== GAMES_HOST) {
    throw new Error(`OGM_GAMES_BIND must be ${GAMES_HOST}`);
  }

  const portValue = required(environment, 'OGM_GAMES_PORT');
  if (!/^\d+$/u.test(portValue)) {
    throw new Error('OGM_GAMES_PORT must be an integer from 1 to 65535');
  }
  const port = Number(portValue);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('OGM_GAMES_PORT must be an integer from 1 to 65535');
  }

  return {
    appOrigin: validateOrigins(required(environment, 'OGM_APP_ORIGIN')),
    host: GAMES_HOST,
    port,
    root: resolve(required(environment, 'OGM_GAMES_ROOT')),
    workerScript: configuredWorkerScript ? resolve(configuredWorkerScript) : DEFAULT_WORKER_SCRIPT,
    ...(apiInternalUrl ? { apiInternalUrl } : {}),
    releaseGate: releaseGate === true,
    requireGameGrants: true,
    enforceFrameAssetAuth,
    audioOutput: audioOutput !== false,
    ...(configuredGamesOrigin ? { gamesOrigin: new URL(configuredGamesOrigin).origin } : {}),
    artifactProofSecret,
  };
}

// Existing installations store the API port in api.env rather than games.env. Read only that value.
function localApiOrigin(environment: NodeJS.ProcessEnv): string | undefined {
  const directory = environment.OGM_ENV_DIR || join(homedir(), '.config', 'ogm', 'env');
  try {
    const content = readFileSync(join(directory, 'api.env'), 'utf8');
    const port = Array.from(content.matchAll(/^\s*OGM_API_PORT\s*=\s*["']?(\d+)["']?\s*$/gmu)).at(-1)?.[1];
    const value = Number(port);
    return port && Number.isSafeInteger(value) && value > 0 && value <= 65535 ? `http://127.0.0.1:${value}` : undefined;
  } catch {
    return undefined;
  }
}

export function readGitVersion(repositoryDirectory: string = cwd()): string {
  try {
    const version = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repositoryDirectory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2_000,
    }).trim();
    return /^[0-9a-f]{40}$/u.test(version) ? version : 'unknown';
  } catch {
    return 'unknown';
  }
}

function required(environment: NodeJS.ProcessEnv, name: string): string {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function validateOrigins(value: string): string {
  const origins = value.split(/\s+/u);
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('OGM_APP_ORIGIN must contain HTTP(S) origins');
    }

    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.origin !== origin) {
      throw new Error('OGM_APP_ORIGIN must contain HTTP(S) origins');
    }
  }
  return origins.join(' ');
}
