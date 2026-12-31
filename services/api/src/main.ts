import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createAdaptorServer } from '@hono/node-server';
import { FsBlobStore } from '@ogm/blob-store';
import { parseRepositoryName } from '@ogm/config';
import { migrate, openDb } from '@ogm/db';

import { createApp } from './app/app.js';
import { HttpError } from './app/errors.js';
import { listenOn } from './app/listen.js';
import { giveUploadsTime } from './app/request-time.js';
import { shutdown } from './app/shutdown.js';
import { loadApiEnv } from './app/env.js';
import { identitySyncConfig } from './app/identity-env.js';
import { roomsConfig } from './app/rooms-env.js';
import { createAppEvents } from './app/events.js';
import { createRegistry } from './app/registry.js';
import { scanRoutes } from './app/routes-scan.js';
import { publicFetch } from './app/public-fetch.js';
import { startStudio } from './app/studio-workers.js';
import type { AppDeps, LogLine } from './app/types.js';
import { readGitVersion } from './app/version.js';
import { parseEmailList } from './auth/access.js';
import { loadAuthEnv } from './auth/env.js';
import { publishesIdle } from './builds/job-lock.js';
import { offersAsCommits, turnedOn } from './forks/offer-switch.js';

const log = (line: LogLine) => console.log(JSON.stringify({ service: 'api', ...line }));

const env = loadApiEnv();
offersAsCommits.on = turnedOn(env.OGM_OFFERS_AS_COMMITS);
const resourceMaintainers = parseEmailList(loadAuthEnv().OGM_MAINTAINER_EMAILS);
const { sqlite, db } = openDb(join(env.OGM_DATA_DIR, 'ogm.sqlite3'));
log({ event: 'migrated', ...migrate({ sqlite }) });

const deps: AppDeps = {
  db,
  sqlite,
  config: {
    internalToken: env.OGM_INTERNAL_TOKEN,
    ...identitySyncConfig(env),
    artifactProofSecret: env.OGM_ARTIFACT_PROOF_SECRET,
    jobTokenSecret: env.OGM_JOB_TOKEN_SECRET,
    blobSigningKey: env.OGM_BLOB_SIGNING_KEY,
    appOrigin: env.OGM_APP_ORIGIN,
    publicOrigin: env.OGM_PUBLIC_ORIGIN,
    ...roomsConfig(env),
    roomGrantSecret: env.OGM_WS_TOKEN_SECRET,
    gamesOrigin: env.OGM_GAMES_ORIGIN,
    commitInternalUrl: env.OGM_COMMIT_INTERNAL_URL,
    commitServiceToken: env.OGM_COMMIT_SERVICE_TOKEN,
    gameTemplateRef: env.OGM_GAME_TEMPLATE_REF,
    instanceRepo: parseRepositoryName(env.OGM_INSTANCE_REPO),
    qaAiurReleaseDir: env.OGM_QA_AIUR_RELEASE_DIR,
    coreRepo: env.OGM_CORE_BUMP_CORE_REPO ? parseRepositoryName(env.OGM_CORE_BUMP_CORE_REPO) : undefined,
    pcCoreRepo: env.OGM_CORE_PC_REPO ? parseRepositoryName(env.OGM_CORE_PC_REPO) : undefined,
    instanceOwnerId: env.OGM_INSTANCE_OWNER_ID,
    gamesRoot: env.OGM_GAMES_ROOT ?? join(env.OGM_DATA_DIR, '..', 'games'),
    newGameLogoWorkspace: env.OGM_NEW_GAME_LOGO_WORKSPACE,
    assetsRoot: env.OGM_ASSETS_ROOT,
    inputCheckKeyFile: join(env.OGM_DATA_DIR, 'input-check.pem'),
    artifactReleaseGate: env.OGM_ARTIFACT_RELEASE_GATE === true,
    gameReleaseCheck: env.OGM_GAME_RELEASE_CHECK === true,
    newGameOwnRepository: env.OGM_NEW_GAME_OWN_REPOSITORY === true,
    requireGameGrants: env.OGM_REQUIRE_GAME_GRANTS !== false,
    instanceAudience: env.OGM_INSTANCE_AUDIENCE,
    allowLegacyFrameAssets: env.OGM_ENFORCE_FRAME_ASSET_AUTH !== true,
    agentSignIn: env.OGM_AGENT_SIGN_IN === true,
    vapidKeyFile: env.OGM_VAPID_KEY_FILE,
    assetWatchToken: env.OGM_ASSET_WATCH_TOKEN,
    vapidSubject: `mailto:${env.OGM_VAPID_SUBJECT}`,
    builderWorkspacesRoot: env.OGM_BUILDER_WORKSPACES_ROOT,
    chatPollMs: env.OGM_CHAT_POLL_MS,
    commandPollMs: env.OGM_COMMAND_POLL_MS,
    aiurEnabled: env.OGM_API_ROLE === 'studio' && env.OGM_AIUR_ENABLED,
    designDefaultMs: env.OGM_DESIGN_DEFAULT_MS,
    voiceQuestionsAt: env.OGM_VOICE_QUESTIONS_AT,
    analyticsRetentionDays: env.OGM_ANALYTICS_RETENTION_DAYS,
    voiceTokenSecret: env.OGM_VOICE_TOKEN_SECRET,
    voiceWsUrl: env.OGM_VOICE_WS_URL,
    voiceHostInternalUrl: env.OGM_VOICE_HOST_INTERNAL_URL,
    voiceInternalSecret: env.OGM_VOICE_INTERNAL_SECRET,
    narrationConcurrency: env.OGM_NARRATION_CONCURRENCY,
    defaultDailyAllowanceMicroUsd: env.OGM_DEFAULT_DAILY_ALLOWANCE_MICROUSD,
    creatorJobLimit: env.OGM_CREATOR_JOB_LIMIT,
    defaultDailyAllowanceConfigured: env.defaultDailyAllowanceConfigured,
    resetZoneDefault: env.OGM_RESET_ZONE_DEFAULT,
    testerNewGamesPerDay: env.OGM_TESTER_NEW_GAMES_PER_DAY,
    plannerTicketLimit: env.OGM_NEW_GAME_PLAN_TICKET_LIMIT,
    intakeDir: env.OGM_INTAKE_DIR,
    reportBundleMaxBytes: env.OGM_REPORT_BUNDLE_MAX_BYTES,
    blobPutMaxBytes: env.OGM_BLOB_PUT_MAX_BYTES,
    uploadMinFreeGb: env.OGM_UPLOAD_MIN_FREE_GB,
  },
  blobStore: new FsBlobStore({
    root: env.OGM_BLOB_ROOT,
    signingKey: env.OGM_BLOB_SIGNING_KEY,
    publicOrigin: env.OGM_PUBLIC_ORIGIN,
  }),
  events: createAppEvents(log),
  registry: createRegistry(),
  // The studio replaces this with its daemons; prod has none.
  aiurClientForGame: async () => {
    throw new HttpError(503, 'daemon_credentials_unavailable');
  },
  version: readGitVersion(),
  startedAtMs: Date.now(),
  log,
};

// Prod starts no worker: its database is a copy of the studio's (#3336).
const studio = env.OGM_API_ROLE === 'studio' ? await startStudio(deps, env, resourceMaintainers) : null;
const app = createApp(deps);
(await scanRoutes(app, { deps, role: env.OGM_API_ROLE })).mounted.forEach((m) => log({ event: 'mounted', ...m }));
const workers = await studio?.afterRoutes();

const server = createAdaptorServer({ fetch: app.fetch, hostname: env.OGM_LISTEN_HOST });
const publicServer = createAdaptorServer({
  fetch: publicFetch(app.fetch, deps.config.internalToken),
  hostname: env.OGM_LISTEN_HOST,
});
for (const one of [server, publicServer]) giveUploadsTime(one as Server);
// 'listening' fires on a later tick, so these handlers registered after listen() still run.
const mismatch = (listener: string) => (): never => {
  log({ event: 'socket_port_mismatch', listener });
  process.exit(1);
};
const socket = listenOn(server as Server, 'internal', env.OGM_API_PORT, env.OGM_LISTEN_HOST, {
  onMismatch: mismatch('listening'),
});
const publicSocket = listenOn(publicServer as Server, 'public', env.OGM_PUBLIC_API_PORT, env.OGM_LISTEN_HOST, {
  onMismatch: mismatch('public_listening'),
});
const logListening = (s: Server, event: string, socket: string) => () => {
  const port = (s.address() as AddressInfo | null)?.port;
  log({ event, host: env.OGM_LISTEN_HOST, port, socket });
};
server.once('listening', logListening(server as Server, 'listening', socket));
publicServer.once('listening', logListening(publicServer as Server, 'public_listening', publicSocket));
process.once('SIGTERM', () => {
  void shutdown({
    publishes: publishesIdle,
    stop: () => workers?.stop(),
    drains: () => workers?.drains() ?? {},
    servers: [publicServer as Server, server as Server],
    close: () => sqlite.close(),
    log,
    exit: (code) => process.exit(code),
  });
});
