import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { withBrowser } from '../../qa.js';
import { reviewE2e } from '../../qa-review-e2e.js';
import { readEnvFile } from '../publish/index.js';
import { qaAppOrigin } from '../../qa-origin.js';

// Every run seeds and deletes fixtures on the host's one QA game, and starts by clearing what a dead run left, so two
// runs at once (the deploy hook and a manual run) wipe each other's cards (#875). One run at a time per host.
const LOCK_WAIT_MS = 30 * 60_000;

function headSha(cwd: string): string {
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

export const command: GmCommand = {
  name: 'qa review-e2e',
  summary: 'open ticket details, then complete a review round and a Command as the QA creator, at four sizes',
  usage: '[--sha <deployed sha>] [--origin <app origin>] [--out <dir>] [--daemon]',
  example: 'qa review-e2e --sha 56d3dc1a2',
  flags: {
    sha: { type: 'string', help: 'the deployed web commit, which names the stills folder (default: this checkout)' },
    origin: { type: 'string', help: 'the app origin (default: the QA origin, the tailnet preview)' },
    api: { type: 'string', help: 'the API the host reaches (default: http://127.0.0.1:<OGM_API_PORT>)' },
    out: { type: 'string', help: 'stills folder (default: assets-local/review/app/qa-e2e/<sha>)' },
    'inject-regression': { type: 'boolean', help: 'test only: hide the round note box, which the run must catch' },
    'creator-only': { type: 'boolean', help: 'check creator ticket and review reads; owner verdicts are not checked' },
    'break-media': { type: 'boolean', help: 'test only: the review picture answers 404, which the run must catch' },
    daemon: { type: 'boolean', help: 'run verdict delivery through a disposable isolated Aiur daemon' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help qa review-e2e');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const api = readEnvFile(join(envDir, 'api.env'));
    const qa = readEnvFile(join(envDir, 'qa.env'));
    const origin = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir }, flags.origin as string | undefined);
    const apiUrl =
      (flags.api as string | undefined) ?? (api.OGM_API_PORT ? `http://127.0.0.1:${api.OGM_API_PORT}` : '');
    const done = (code: number) => {
      ctx.out(`exit=${code} ${flags['creator-only'] === true ? 'qa-review-creator-e2e' : 'qa-review-e2e'}`);
      return code;
    };
    if (flags['creator-only'] === true && (flags['break-media'] === true || flags['inject-regression'] === true)) {
      ctx.err('qa review-e2e: regression injection requires the full owner check');
      return done(EXIT.failed);
    }
    if (flags['creator-only'] === true && flags.daemon === true) {
      ctx.err('qa review-e2e: the daemon check requires the full owner check');
      return done(EXIT.failed);
    }
    const missing = [
      !origin && 'OGM_APP_ORIGIN (api.env)',
      !apiUrl && 'OGM_API_PORT (api.env)',
      !api.OGM_INTERNAL_TOKEN && 'OGM_INTERNAL_TOKEN (api.env)',
      !(qa.OGM_QA_SESSION_COOKIE_NAME && qa.OGM_QA_SESSION_COOKIE) &&
        'the QA session (qa.env: run ops/bin/ogm-qa-session)',
    ].filter(Boolean);
    if (missing.length) {
      ctx.err(`qa review-e2e: missing ${missing.join(', ')} in ${envDir}`);
      return done(EXIT.failed);
    }
    if (qa.OGM_QA_SESSION_EXPIRES && Date.parse(qa.OGM_QA_SESSION_EXPIRES) <= Date.now()) {
      ctx.err('qa review-e2e: the QA session expired; run ops/bin/ogm-qa-session');
      return done(EXIT.failed);
    }
    const sha = (flags.sha as string | undefined) ?? headSha(ctx.cwd);
    const out = resolve(ctx.cwd, (flags.out as string | undefined) ?? join('assets-local/review/app/qa-e2e', sha));
    let results: Awaited<ReturnType<typeof reviewE2e>> | undefined;
    let lock: { release(): void } | undefined;
    let failure: Error | undefined;
    let daemonRequested = false;
    const lease = randomBytes(16).toString('hex');
    const daemonControl = async (method: 'POST' | 'DELETE') => {
      const response = await fetch(`${apiUrl.replace(/\/$/, '')}/internal/qa/review-daemon`, {
        method,
        headers: { 'x-ogm-internal': api.OGM_INTERNAL_TOKEN!, 'content-type': 'application/json' },
        body: JSON.stringify({ lease }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!response.ok)
        throw new Error(`QA daemon ${method === 'POST' ? 'start' : 'cleanup'} returned ${response.status}`);
    };
    try {
      const { acquireSlot } = await import('@ogm/gm-verify');
      const waitMs = Number(ctx.env?.OGM_QA_LOCK_WAIT_MS) || LOCK_WAIT_MS;
      lock = await acquireSlot({
        // Keyed on the env dir, which names the QA game, so every run against that game shares one lock.
        runtimeDir: join(envDir, 'qa-review-e2e-lock'),
        slots: 1,
        waitMs,
        pollMs: 1_000,
      }).catch((error: Error) => {
        if (!error.message.startsWith('no free capture slot')) throw error;
        throw new Error(`another review E2E still held the QA game after ${waitMs} ms`);
      });
      if (flags.daemon === true) {
        daemonRequested = true;
        await daemonControl('POST');
      }
      results = await withBrowser(ctx, (browser) =>
        reviewE2e(browser, {
          origin,
          api: apiUrl.replace(/\/$/, ''),
          internalToken: api.OGM_INTERNAL_TOKEN!,
          cookie: { name: qa.OGM_QA_SESSION_COOKIE_NAME!, value: qa.OGM_QA_SESSION_COOKIE! },
          out,
          injectRegression: flags['inject-regression'] === true,
          breakMedia: flags['break-media'] === true,
          creatorOnly: flags['creator-only'] === true,
          ...(flags.daemon === true ? { daemonLease: lease } : {}),
          stamp: `${sha
            .slice(0, 12)
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')}-${Date.now().toString(36)}`,
        }),
      );
    } catch (error) {
      failure = error as Error;
    } finally {
      if (daemonRequested) {
        try {
          await daemonControl('DELETE');
        } catch (error) {
          const cleanup = error as Error;
          failure = failure ? new Error(`${failure.message}; ${cleanup.message}`) : cleanup;
        }
      }
      lock?.release();
    }
    if (failure) {
      ctx.err(`qa review-e2e: ${failure.message}`);
      return done(EXIT.failed);
    }
    if (!results) {
      ctx.err('qa review-e2e: no results');
      return done(EXIT.failed);
    }
    if (flags['creator-only'] === true && !ctx.json) ctx.out('owner review and Command verdicts: unchecked');
    const ok = results.every((result) => result.ok);
    if (ctx.json)
      printJson(ctx, {
        ok,
        out: relative(ctx.cwd, out) || '.',
        results,
        ...(flags['creator-only'] === true ? { ownerVerdicts: 'unchecked' } : {}),
      });
    else {
      for (const result of results) ctx.out(`${result.viewport} ${result.ok ? 'pass' : `fail: ${result.failure}`}`);
      ctx.out(`stills ${relative(ctx.cwd, out) || '.'}`);
    }
    return done(ok ? EXIT.ok : EXIT.failed);
  },
};
