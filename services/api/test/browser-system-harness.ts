/* The real auth route reads its environment at setup; isolate test-only values in this worker. */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { serve } from '@hono/node-server';
import { schema } from '@ogm/db';

import { createChatJobDirectory } from '../src/build-chat/job-directory.js';
import type { LogLine } from '../src/app/types.js';
import { completeBuildCache } from '../src/builds/cache-plan.js';
import { FsBaseDocSource } from '../src/design/base-doc.js';
import { ensureMainBranch } from '../src/design/store.js';
import { storePublishedDesigns } from '../src/published-design/store.js';
import { createApp as createGamesHost } from '../../games-host/src/server.js';

import { type DirectApiFixture, SESSION_SECRET, setBrowserSystemEnv } from './browser-system-env.js';
import { frameRuntime, publishBrowserSystemBuild, uploadBrowserSystemBuild } from './browser-system-publish.js';
import { makeApp, makeDeps } from './helpers.js';

const run = promisify(execFile);
const publishedDesigns = fileURLToPath(new URL('../../../ops/railway/published-designs.mjs', import.meta.url));

async function fixtureFetch(deps: ReturnType<typeof makeDeps>, directApi: DirectApiFixture | undefined, role?: 'prod') {
  if (!directApi) return (await makeApp(deps)).app.fetch;
  // Browser preparation builds the API. Use its executable routes so Playwright does not transform the full API tree.
  const [{ createApp, scanRoutes }, { publicFetch }] = await Promise.all([
    import('../dist/app/app.js'),
    import('../dist/app/public-fetch.js'),
  ]);
  const app = createApp(deps);
  await scanRoutes(app, { deps, ...(role ? { role } : {}) });
  return publicFetch(app.fetch, deps.config.internalToken);
}

/** Start the actual API routes with a private database, mail outbox and filesystem. */
export async function startBrowserSystem(
  appOrigin: string,
  editorBuildDirectory?: string,
  gamesOrigin?: string,
  directApi?: DirectApiFixture,
  options: { port?: number; onBootLog?: (line: LogLine) => void; checkReady?: (origin: string) => Promise<void> } = {},
) {
  const scratch = mkdtempSync(join(tmpdir(), 'ogm-browser-system-'));
  const restoreEnv = setBrowserSystemEnv(scratch, appOrigin, directApi);
  let deps: ReturnType<typeof makeDeps> | undefined;
  let server: ReturnType<typeof serve> | undefined;
  let gamesServer: ReturnType<typeof serve> | undefined;
  let productionServer: ReturnType<typeof serve> | undefined;
  let pendingBuild: Promise<unknown> | undefined;
  let closing = false;
  const cleanup = async () => {
    closing = true;
    try {
      await pendingBuild?.catch(() => undefined);
      for (const open of [productionServer, gamesServer, server]) {
        if (!open?.listening) continue;
        const closed = new Promise<void>((resolve, reject) =>
          open.close((error) => (error ? reject(error) : resolve())),
        );
        open.closeAllConnections();
        await closed;
      }
    } finally {
      try {
        deps?.sqlite.close();
      } finally {
        restoreEnv();
        rmSync(scratch, { recursive: true, force: true });
      }
    }
  };
  try {
    deps = makeDeps();
    let booting = true;
    if (options.onBootLog) {
      const log = deps.log;
      deps.log = (line) => {
        log(line);
        if (booting) options.onBootLog?.(line);
      };
    }
    deps.config.appOrigin = appOrigin;
    if (gamesOrigin) deps.config.gamesOrigin = gamesOrigin;
    deps.reviewLogPath = join(scratch, 'review-feed.log');
    const fetchRequest = await fixtureFetch(deps, directApi);
    server = serve({ fetch: fetchRequest, hostname: '127.0.0.1', port: options.port ?? 0 });
    await new Promise<void>((resolve, reject) => {
      server!.once('listening', resolve);
      server!.once('error', reject);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('API did not bind a TCP port');
    const apiOrigin = `http://127.0.0.1:${address.port}`;
    await options.checkReady?.(apiOrigin);
    booting = false;
    const publishBuild = (owner: string) => publishBrowserSystemBuild(deps!, owner);
    return {
      origin: apiOrigin,
      /** The same data behind the routes of the production role (#3310): what the app gets from Railway. */
      async serveProduction() {
        const { sqlite, db, config } = deps!;
        const production = { ...makeDeps(), sqlite, db, config: { ...config } };
        productionServer = serve({
          fetch: await fixtureFetch(production, directApi, 'prod'),
          hostname: '127.0.0.1',
          port: 0,
        });
        await new Promise((resolve) => productionServer!.once('listening', resolve));
        return `http://127.0.0.1:${(productionServer.address() as AddressInfo).port}`;
      },
      /** What the studio does every minute (#3723): keep the design a published game starts with, for the prod role. */
      storePublishedDesigns: () => storePublishedDesigns(deps!, new FsBaseDocSource(deps!.config.gamesRoot)),
      /** The copy that the rehearsal puts on Railway: this data, and the designs that ops/railway adds to it. */
      async copyDatabase(file: string) {
        deps!.sqlite.prepare('VACUUM INTO ?').run(file);
        await run(process.execPath, [publishedDesigns, file, deps!.config.gamesRoot]);
      },
      /** The secrets behind what a player already holds. Another API on the same data has to share them. */
      playerSecrets: () => ({
        OGM_SESSION_SECRET: SESSION_SECRET,
        OGM_PLAY_TOKEN_SECRET: deps!.config.playTokenSecret ?? '',
      }),
      setAccountRole(email: string, role: 'admin' | 'player') {
        deps!.sqlite.prepare('UPDATE allowed_users SET role = ? WHERE email = ?').run(role, email);
      },
      configureRooms(url: string, internalSecret: string, grantSecret: string) {
        deps!.config.roomsInternalUrl = url;
        deps!.config.roomsInternalSecret = internalSecret;
        deps!.config.roomGrantSecret = grantSecret;
        deps!.config.publicOrigin = url;
      },
      givePeerPlayAccess(gameId: string) {
        deps!.sqlite
          .prepare(
            "INSERT INTO game_access (game_id, email, access, updated_by, updated_at) VALUES (?, 'peer@example.test', 'play', 'system-test', '2026-12-09T00:00:00.000Z')",
          )
          .run(gameId);
      },
      configureVoice(url: string) {
        deps!.config.voiceTokenSecret = 'local-test-voice-secret-0123456789';
        deps!.config.voiceWsUrl = url;
      },
      exhaustWeeklyJobs() {
        deps!.db.insert(schema.weeklyJobBudgets).values({ email: 'player@example.test', newGames: 0, edits: 0 }).run();
      },
      async seedEditor(buildDirectory = editorBuildDirectory) {
        const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
        const buildId = 'build_01BX5ZZKBKACTAV9WEVGEMMVRZ';
        const directory = join(deps!.config.gamesRoot, gameId, buildId);
        mkdirSync(join(directory, 'assets'), { recursive: true });
        // Match gm publish: Vite needs a relative base when served under /g/<game>/<build>/.
        if (buildDirectory) {
          cpSync(buildDirectory, directory, { recursive: true });
          const blobs = join(buildDirectory, 'a');
          if (existsSync(blobs)) cpSync(blobs, join(deps!.config.gamesRoot, '_a'), { recursive: true });
        } else {
          const template = resolve('..', '..', 'templates', 'game-3d');
          pendingBuild = run(
            process.execPath,
            [
              join(template, 'node_modules', 'vite', 'bin', 'vite.js'),
              'build',
              '--base=./',
              '--mode=draft',
              '--outDir',
              directory,
            ],
            { cwd: template },
          );
          await pendingBuild;
        }
        if (closing) throw new Error('system closed while staging the editor build');
        const assetDir = join(directory, 'a');
        const planPath = join(directory, 'assets', 'cache-plan.json');
        if (existsSync(assetDir) && existsSync(planPath)) {
          const plan = JSON.parse(readFileSync(planPath, 'utf8')) as { entries: { url: string }[] };
          const planned = new Set(
            plan.entries.filter(({ url }) => url.startsWith('/a/')).map(({ url }) => url.slice(3)),
          );
          for (const name of readdirSync(assetDir)) if (!planned.has(name)) rmSync(join(assetDir, name));
        }
        await completeBuildCache({
          root: deps!.config.gamesRoot,
          files: directory,
          gameId,
          buildId,
          previousBuildId: null,
          sdkVersion: '1.0.0',
          privateAssets: true,
        });
        writeFileSync(join(directory, '.complete'), '');
        const branch = ensureMainBranch(deps!.sqlite, gameId);
        deps!.sqlite.prepare('UPDATE branches SET latest_build_id = ? WHERE id = ?').run(buildId, branch.id);
        deps!.db
          .insert(schema.builds)
          .values({
            id: buildId,
            gameId,
            branchId: branch.id,
            gitSha: 'a'.repeat(40),
            sdkVersion: '1.0.0',
            saveSchemaVersion: 1,
            achievementCatalogHash: 'b'.repeat(64),
            status: 'tested',
            artifact: 'present',
            artifactPath: directory,
            createdAt: new Date().toISOString(),
          })
          .run();
        const gameHost = createGamesHost({
          appOrigin: directApi?.previewOrigin ?? appOrigin,
          root: deps!.config.gamesRoot,
          version: 'test',
          workerScript: join(scratch, 'game-cache.js'),
          frameRuntimeSource: frameRuntime(),
          artifactProofSecret: deps!.config.artifactProofSecret,
          requireGameGrants: true,
          authorize: async (request) => {
            const response = await fetch(`${apiOrigin}/api/v1/artifacts/authorize`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(request),
            });
            return response.ok && ((await response.json()) as { allowed: boolean }).allowed;
          },
        });
        gamesServer = serve({ fetch: gameHost.fetch, hostname: '127.0.0.1', port: 0 });
        await new Promise<void>((resolve, reject) => {
          gamesServer!.once('listening', resolve);
          gamesServer!.once('error', reject);
        });
        const address = gamesServer.address();
        if (!address || typeof address === 'string') throw new Error('games host did not bind a TCP port');
        const origin = `http://127.0.0.1:${address.port}`;
        deps!.config.gamesOrigin = directApi && gamesOrigin ? gamesOrigin : origin;
        return { origin, gameId, buildId, branchId: branch.id };
      },
      uploadBuild: (store: string, secret: string) => uploadBrowserSystemBuild(deps!, store, secret),
      editorTransactions: () =>
        (
          deps!.sqlite.prepare('SELECT label, commands_json FROM design_transactions ORDER BY rev').all() as {
            label: string;
            commands_json: string;
          }[]
        ).map(({ label, commands_json }) => ({ label, commands: JSON.parse(commands_json) as unknown })),
      publishListed() {
        const game = deps!.sqlite
          .prepare("UPDATE games SET visibility = 'listed', repo_url = coalesce(repo_url, ?) RETURNING owner_id")
          .get(directApi ? 'https://example.test/example/game' : null) as { owner_id: string } | undefined;
        if (!game) throw new Error('seed a game before publishing');
        publishBuild(game.owner_id);
      },
      makePlayer() {
        const owner = 'u_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e03';
        deps!.sqlite
          .prepare(
            'INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
          )
          .run(owner, 'Game owner', 'owner@example.test');
        // The signed-in account becomes a player on the allow list, the only account type there is (core#2272).
        deps!.sqlite.prepare("UPDATE allowed_users SET role = 'player' WHERE email = 'player@example.test'").run();
        deps!.sqlite.prepare("UPDATE games SET owner_id = ?, visibility = 'listed'").run(owner);
        publishBuild(owner);
      },
      reports: () =>
        deps!.sqlite.prepare('SELECT game_id, build_hash, text FROM reports ORDER BY created_at').all() as {
          game_id: string;
          build_hash: string;
          text: string | null;
        }[],
      seedChat() {
        const user = deps!.sqlite.prepare('SELECT id FROM user WHERE email = ?').get('player@example.test') as
          { id: string } | undefined;
        if (!user) throw new Error('sign in before seeding chat');
        const at = '2026-11-01T00:00:00.000Z';
        const gameId = 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';
        const jobId = 'j_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e6f';
        deps!.db
          .insert(schema.games)
          .values({
            id: gameId,
            ownerId: user.id,
            title: 'Test game',
            slug: 'test-game',
            visibility: 'private',
            repoVisibility: 'private',
            createdAt: at,
          })
          .run();
        deps!.db
          .insert(schema.gameDaemons)
          .values({
            slug: 'test-game',
            repo: 'example/game',
            checkoutPath: join(scratch, 'game'),
            unit: 'test.service',
            envFile: join(scratch, 'test.env'),
            port: 43178,
            status: 'running',
            maxConcurrentAgents: 1,
            createdAt: at,
          })
          .run();
        deps!.db
          .insert(schema.jobs)
          .values({
            id: jobId,
            gameId,
            creatorId: user.id,
            branchId: 'main',
            kind: 'feature',
            complexity: 1,
            state: 'running',
            start: 'now',
            slot: 'edit',
            plan: JSON.stringify({
              title: 'Build a lantern',
              summary: 'Add a lantern',
              scope: { included: ['lantern'], excluded: [] },
              tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['It glows'] }],
            }),
            reservation: JSON.stringify({ amountMicroUsd: 500000, sizeClass: 'small', confidence: 'low' }),
            hardCapMicroUsd: 500000,
            aiurRepo: 'example/game',
            aiurIssueNumber: 42,
            createdAt: at,
            updatedAt: at,
          })
          .run();
        deps!.registry.chatJobs = createChatJobDirectory(deps!.db);
        return jobId;
      },
      setInstanceOwner() {
        const user = deps!.sqlite.prepare('SELECT id FROM user WHERE email = ?').get('player@example.test') as
          { id: string } | undefined;
        if (!user) throw new Error('sign in before setting the instance owner');
        deps!.config.instanceOwnerId = user.id;
      },
      seedReview() {
        deps!.db
          .insert(schema.reviewRounds)
          .values({
            id: 'round-local',
            gameId: 'g_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01',
            track: 'art',
            phase: 'mock',
            category: 'art',
            round: 1,
            ticket: '42',
            sha: 'a'.repeat(40),
            media: '[]',
            question: 'Is the lantern ready?',
            postedAt: '2026-11-01T00:00:00.000Z',
          })
          .run();
      },
      reviewLog: () => readFileSync(join(scratch, 'review-feed.log'), 'utf8'),
      reviewVerdict: () =>
        deps!.sqlite.prepare('SELECT verdict, notes FROM review_rounds WHERE id = ?').get('round-local') as
          { verdict: string | null; notes: string | null } | undefined,
      chatTexts: () =>
        (
          deps!.sqlite.prepare("SELECT text FROM build_chat_messages WHERE actor = 'creator' ORDER BY seq").all() as {
            text: string;
          }[]
        ).map(({ text }) => text),
      outbox: () =>
        deps!.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[],
      close: cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
