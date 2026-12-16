import { serve, type ServerType } from '@hono/node-server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process, { argv, env } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadGamesHostEnv, readGitVersion } from './env.js';
import { createApp } from './server.js';
import { createAuthorizationLogger } from './auth-diagnostics.js';
import { checkAuthorizationApi } from './authorization-check.js';

const MAX_FRAME_RUNTIME_BYTES = 4 * 1024 * 1024;

function loadFrameRuntime(read: () => string, required: boolean): string | undefined {
  let source: string | undefined;
  try {
    source = read();
  } catch {
    source = undefined;
  }
  if (source?.trim() && Buffer.byteLength(source, 'utf8') <= MAX_FRAME_RUNTIME_BYTES) return source;
  if (required) throw new Error('games-host frame runtime bundle is unavailable or invalid');
  return undefined;
}

export function main(environment: NodeJS.ProcessEnv = env, options: { readRuntime?: () => string } = {}): ServerType {
  const config = loadGamesHostEnv(environment);
  const readRuntime =
    options.readRuntime ??
    (() => readFileSync(fileURLToPath(import.meta.resolve('@gm/host/frame-runtime-bundle')), 'utf8'));
  const frameRuntimeSource = loadFrameRuntime(readRuntime, config.enforceFrameAssetAuth);
  const check = async (
    request: object,
  ): Promise<{ allowed: boolean; cacheable?: boolean; previewAccessId?: string }> => {
    if (!config.apiInternalUrl) throw new Error('authorization service unavailable');
    return checkAuthorizationApi(config.apiInternalUrl, request);
  };
  const app = createApp({
    appOrigin: config.appOrigin,
    root: config.root,
    version: readGitVersion(fileURLToPath(new URL('../../..', import.meta.url))),
    workerScript: config.workerScript,
    frameRuntimeSource,
    releaseGate: config.releaseGate,
    requireGameGrants: config.requireGameGrants,
    allowLegacyFrameAssets: !config.enforceFrameAssetAuth,
    audioOutput: config.audioOutput,
    onAuthorizationFailure: createAuthorizationLogger((line) => console.warn(line)),
    ...(config.gamesOrigin ? { gamesOrigin: config.gamesOrigin } : {}),
    artifactProofSecret: config.artifactProofSecret,
    authorize: async (request) => {
      return check(request);
    },
    resolvePreview: async (gameId, preview) => {
      const result = await check({ gameId, preview });
      return result.allowed === true && typeof result.previewAccessId === 'string' ? result.previewAccessId : null;
    },
  });
  const server = serve({
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  });

  const shutdown = () => {
    server.close((error) => {
      if (error) {
        process.exitCode = 1;
      }
    });
  };
  server.once('listening', () => {
    console.log(JSON.stringify({ event: 'listening', service: 'games-host' }));
    process.once('SIGTERM', shutdown);
  });
  server.once('error', () => {
    process.exitCode = 1;
    console.error(JSON.stringify({ event: 'server-error', service: 'games-host' }));
  });
  server.once('close', () => {
    process.removeListener('SIGTERM', shutdown);
  });

  return server;
}

const entryPath = argv[1];
if (entryPath !== undefined && pathToFileURL(resolve(entryPath)).href === import.meta.url) {
  main();
}
