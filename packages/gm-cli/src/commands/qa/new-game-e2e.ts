import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { webDeploymentSha } from '../../qa-deployment.js';
import { NewGameQaApi } from '../../qa-new-game-api.js';
import { cleanupQaGame } from '../../qa-new-game-cleanup.js';
import { assertQaRepositories, qaCleanupRepository } from '../../qa-new-game-checks.js';
import { hostQaCleanup } from '../../qa-new-game-cleanup-host.js';
import { qaGitHubRequest } from '../../qa-new-game-gh-request.js';
import { QaCreateFenceClient } from '../../qa-new-game-fence.js';
import { newGameParents } from '../../qa-new-game-github.js';
import { readNewGameDecisionInventory } from '../../qa-new-game-decisions.js';
import { checkNewGameQaHost, newGameQaConfig, verifyNewGameQaTarget } from '../../qa-new-game-preflight.js';
import { runNewGameQa, type NewGameCaptureResult } from '../../qa-new-game-run.js';
import { newGameViewport } from '../../qa-new-game-viewport.js';
import { verifyNewGame } from '../../qa-new-game-verify.js';
import { withBrowser } from '../../qa.js';
import { readEnvFile } from '../publish/index.js';

const LEGACY_QA_GAMES = [
  'g_46f6bd39-1167-4e4b-8381-ba7d80f31af1',
  'g_e034df03-f865-417b-9b51-0b209987dc54',
  'g_dd2c5ea5-1d9b-4a03-bfee-d4adab6f0d4a',
  'g_291c020f-112e-4c5f-bb80-7c0098622fcb',
  'g_e5502ee0-f570-4f91-93dc-6a47db61abb8',
] as const;
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
] as const;

function urls(origin: string, api: string): { origin: string; api: string } {
  const app = new URL(origin);
  const internal = new URL(api);
  if (
    (app.protocol !== 'https:' && !(app.protocol === 'http:' && app.hostname === '127.0.0.1')) ||
    app.username ||
    app.password ||
    app.pathname !== '/' ||
    app.search ||
    app.hash
  )
    throw new Error('app origin must be an HTTPS origin');
  if (
    internal.protocol !== 'http:' ||
    internal.hostname !== '127.0.0.1' ||
    internal.username ||
    internal.password ||
    internal.pathname !== '/' ||
    internal.search ||
    internal.hash
  )
    throw new Error('internal API must be a loopback HTTP origin');
  return { origin: app.origin, api: internal.origin };
}

export const command: GmCommand = {
  name: 'qa new-game-e2e',
  summary: 'create and clean up a QA game at phone portrait and landscape sizes',
  usage: '[--sha <deployed sha>] [--origin <app origin>] [--api <loopback url>] [--out <dir>] [--preflight]',
  example: 'qa new-game-e2e --sha 56d3dc1a2',
  flags: {
    sha: { type: 'string', help: 'expected preview commit (default: read the preview deployment marker)' },
    origin: { type: 'string', help: 'expected configured QA app origin (the tailnet preview)' },
    api: { type: 'string', help: 'loopback API origin (default: OGM_API_PORT in api.env)' },
    out: { type: 'string', help: 'stills, MP4s and recovery state folder' },
    preflight: {
      type: 'boolean',
      help: 'check the deployment, fixed maker, repository and host without creating a game',
    },
  },
  async run(ctx, args, flags) {
    if (args.length) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help qa new-game-e2e');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const apiEnv = readEnvFile(join(envDir, 'api.env'));
    const qa = readEnvFile(join(envDir, 'qa.env'));
    const expectedSha = flags.sha as string | undefined;
    const preflight = flags.preflight === true;
    const done = (code: number) => {
      if (!ctx.json) ctx.out(`exit=${code} qa-new-game-${preflight ? 'preflight' : 'e2e'}`);
      return code;
    };
    if (expectedSha !== undefined && !/^[a-f0-9]{7,40}$/iu.test(expectedSha)) {
      ctx.err('qa new-game-e2e: invalid deployed SHA');
      return done(EXIT.failed);
    }
    const env = { ...ctx.env, OGM_ENV_DIR: envDir, OGM_QA_ALLOW_PUBLIC: undefined };
    const apiUrl =
      (flags.api as string | undefined) ?? (apiEnv.OGM_API_PORT ? `http://127.0.0.1:${apiEnv.OGM_API_PORT}` : '');
    let lock: { release(): void } | undefined;
    try {
      const origin = qaAppOrigin(env);
      if (typeof flags.origin === 'string' && qaAppOrigin(env, flags.origin) !== origin)
        throw new Error('--origin must match the configured QA app origin');
      const config = newGameQaConfig(apiEnv, qa, origin, apiUrl);
      const { repo, instanceRepo, cookie, token } = config;
      const addresses = urls(origin, apiUrl);
      if (!preflight) {
        const { acquireSlot } = await import('@ogm/gm-verify');
        lock = await acquireSlot({
          runtimeDir: join(envDir, 'qa-new-game-e2e-lock'),
          slots: 1,
          waitMs: 30 * 60_000,
          pollMs: 1_000,
        });
      }
      const request = qaGitHubRequest(ctx.env);
      const api = new NewGameQaApi(addresses.api, token);
      const sha = await verifyNewGameQaTarget(config, addresses, expectedSha, api, request);
      checkNewGameQaHost(ctx.env);
      if (preflight) {
        if (ctx.json) printJson(ctx, { ok: true, sha });
        else ctx.out(`preflight pass for preview ${sha}`);
        return done(EXIT.ok);
      }
      const out = resolve(
        ctx.cwd,
        (flags.out as string | undefined) ?? join('assets-local/review/app/new-game-e2e', sha.slice(0, 12)),
      );
      const fence = new QaCreateFenceClient(addresses.api, token);
      const run = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
      const captureOut = join(out, 'runs', run);
      const probe = `g_qa-fence-probe-${run}`;
      await fence.acquire(probe, run);
      await fence.release(probe, run);
      const result = await runNewGameQa(
        { out, repo, run, legacyRepo: instanceRepo, legacyIds: LEGACY_QA_GAMES },
        {
          inventory: async () => {
            const inventory = await api.games();
            assertQaRepositories(inventory, repo, instanceRepo);
            return inventory.games.map((game) => game.id);
          },
          cleanup: async (id, cleanupRun, ready) => {
            await fence.acquire(id, cleanupRun);
            const report = await api.report(id);
            const cleanupRepo = qaCleanupRepository(report.game.repository, repo, instanceRepo);
            await cleanupQaGame(
              id,
              cleanupRepo,
              hostQaCleanup(api, cleanupRepo, cookie, cleanupRun, request, ctx.env, ready, (gameId) =>
                fence.terminal(gameId),
              ),
            );
            await fence.release(id, cleanupRun);
          },
          release: (id, cleanupRun) => fence.release(id, cleanupRun),
          capture: (created) =>
            withBrowser(ctx, async (browser) => {
              const rows: NewGameCaptureResult[] = [];
              for (const viewport of VIEWPORTS) {
                try {
                  const row = await newGameViewport(browser, {
                    origin: addresses.origin,
                    cookie,
                    out: captureOut,
                    viewport,
                    onCreated: created,
                    verify: (page, gameId, requestId, finishedAt, still) =>
                      verifyNewGame(
                        page,
                        gameId,
                        requestId,
                        repo,
                        api,
                        (r, id) => newGameParents(r, id, request),
                        (r, slug) => readNewGameDecisionInventory(r, slug, request),
                        finishedAt,
                        still,
                      ),
                    // The durable manifest owns cleanup after the browser slot has been released.
                    cleanup: async () => undefined,
                  });
                  rows.push(row);
                } catch (error) {
                  rows.push({
                    viewport: `${viewport.width}x${viewport.height}`,
                    ok: false,
                    failures: [error instanceof Error ? error.message.split('\n')[0]! : 'browser setup failed'],
                    stills: [],
                    mp4: null,
                  });
                }
              }
              return rows;
            }),
        },
      );
      const deploymentVerified = await webDeploymentSha(addresses.origin).then(
        (current) => current === sha,
        () => false,
      );
      if (!deploymentVerified) {
        result.ok = false;
        result.failures.push('preview deployment changed or could not be verified during the run');
      }
      const evidence = { ...result, sha, deploymentVerified, run };
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
      if (ctx.json) printJson(ctx, { ...evidence, out: relative(ctx.cwd, out) || '.' });
      else {
        ctx.out(`preview web SHA ${sha}`);
        for (const row of result.results)
          ctx.out(`${row.viewport} ${row.ok ? 'pass' : `fail: ${row.failures.join('; ')}`}`);
        for (const failure of result.failures) ctx.err(`qa new-game-e2e: ${failure}`);
        ctx.out(`evidence ${relative(ctx.cwd, out) || '.'}`);
      }
      return done(result.ok ? EXIT.ok : EXIT.failed);
    } catch (error) {
      ctx.err(`qa new-game-e2e: ${error instanceof Error ? error.message.split('\n')[0] : 'failed'}`);
      return done(EXIT.failed);
    } finally {
      lock?.release();
    }
  },
};
