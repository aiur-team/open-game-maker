import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

import { EXIT, qaAppOrigin, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { withBrowser, withWebkit } from '../../qa.js';
import { endQaUnfinishedGame, qaMakerId } from '../../qa-chat-access.js';
import { webDeploymentSha } from '../../qa-deployment.js';
import { costLine, elevenLabsUsage, voiceE2e, voiceE2eStepsPassed } from '../../qa-voice-e2e.js';
import { CheckUnavailable, requireExecutorThread } from '../../qa-executor-access.js';
import { executorVoiceE2e, executorVoiceStepsPassed } from '../../qa-executor-voice.js';
import { readEnvFile } from '../publish/index.js';

// Each run replaces the QA game's voice build, so two runs at once (the deploy hook and a manual run) would delete each
// other's build mid-call: one run at a time per host, as the review E2E does.
const LOCK_WAIT_MS = 10 * 60_000;

/** Another browser's run leaves its New Game unfinished, and the offer to continue it covers the chat. */
async function endLeftNewGame(origin: string, qa: Record<string, string | undefined>): Promise<void> {
  await endQaUnfinishedGame(origin, await qaMakerId(origin, qa), qa);
}

export const command: GmCommand = {
  name: 'qa voice-e2e',
  summary: 'dictate into a build chat and hold a short voice session as the QA creator, on the deployed app',
  usage:
    '[--target build|executor] [--sha <deployed sha>] [--browser chromium|webkit] [--origin <app origin>] [--api <url>] [--out <dir>]',
  example: 'qa voice-e2e --sha 56d3dc1a2',
  flags: {
    sha: { type: 'string', help: 'expected web commit, full or abbreviated (default: the served web commit)' },
    browser: { type: 'string', help: 'chromium (default) or webkit, the engine of every iPhone browser' },
    target: { type: 'string', help: 'build (default), or executor on an isolated QA-owned instance' },
    origin: { type: 'string', help: 'the app origin (default: the QA origin, the tailnet preview)' },
    api: { type: 'string', help: 'the API the host reaches (default: http://127.0.0.1:<OGM_API_PORT>)' },
    out: { type: 'string', help: 'evidence folder (default: assets-local/review/app/voice-e2e[-webkit]/<sha>)' },
  },
  async run(ctx, args, flags) {
    if (args.length > 0) throw new UsageError(`unexpected argument ${args[0]}`, 'gm help qa voice-e2e');
    const target = (flags.target as string | undefined) ?? 'build';
    if (target !== 'build' && target !== 'executor')
      throw new UsageError('--target must be build or executor', 'gm help qa voice-e2e');
    const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
    const api = readEnvFile(join(envDir, 'api.env'));
    const qa = readEnvFile(join(envDir, 'qa.env'));
    const voice = readEnvFile(join(envDir, 'voice-host.env'));
    const origin = qaAppOrigin({ ...ctx.env, OGM_ENV_DIR: envDir }, flags.origin as string | undefined);
    const apiUrl =
      (flags.api as string | undefined) ?? (api.OGM_API_PORT ? `http://127.0.0.1:${api.OGM_API_PORT}` : '');
    const done = (code: number) => {
      ctx.out(`exit=${code} qa-voice-e2e`);
      return code;
    };
    const sessionHint =
      target === 'executor' ? 'sign in as the owner of the isolated QA instance' : 'run ops/bin/ogm-qa-session';
    const missing = [
      !origin && 'OGM_WEB_PREVIEW_ORIGIN (web.env)',
      !apiUrl && 'OGM_API_PORT (api.env)',
      !api.OGM_INTERNAL_TOKEN && 'OGM_INTERNAL_TOKEN (api.env)',
      !(qa.OGM_QA_SESSION_COOKIE_NAME && qa.OGM_QA_SESSION_COOKIE) && `the QA session (qa.env: ${sessionHint})`,
    ].filter(Boolean);
    if (missing.length) {
      ctx.err(`qa voice-e2e: missing ${missing.join(', ')} in ${envDir}`);
      return done(EXIT.failed);
    }
    if (qa.OGM_QA_SESSION_EXPIRES && Date.parse(qa.OGM_QA_SESSION_EXPIRES) <= Date.now()) {
      ctx.err(`qa voice-e2e: the QA session expired; ${sessionHint}`);
      return done(EXIT.failed);
    }
    const engine = (flags.browser as string | undefined) ?? 'chromium';
    if (engine !== 'chromium' && engine !== 'webkit')
      throw new UsageError('--browser must be chromium or webkit', 'gm help qa voice-e2e');
    const expected = (flags.sha as string | undefined)?.toLowerCase();
    if (expected !== undefined && !/^[0-9a-f]{7,40}$/u.test(expected))
      throw new UsageError('--sha must be a 7 to 40 character hex commit SHA', 'gm help qa voice-e2e');
    let sha: string;
    let out: string;
    let result: Awaited<ReturnType<typeof voiceE2e>>;
    let lock: { release(): void } | undefined;
    try {
      const { acquireSlot } = await import('@ogm/gm-verify');
      const waitMs = Number(ctx.env?.OGM_QA_LOCK_WAIT_MS) || LOCK_WAIT_MS;
      lock = await acquireSlot({
        runtimeDir: join(envDir, 'qa-voice-e2e-lock'),
        slots: 1,
        waitMs,
        pollMs: 1_000,
      }).catch((error: Error) => {
        if (!error.message.startsWith('no free capture slot')) throw error;
        throw new Error(`another voice E2E still held the QA game after ${waitMs} ms`);
      });
      sha = await webDeploymentSha(origin);
      if (expected && !sha.startsWith(expected))
        throw new Error(`expected web build ${expected}, preview serves ${sha}`);
      await (target === 'executor' ? requireExecutorThread(origin, qa) : endLeftNewGame(origin, qa));
      const evidence = engine === 'webkit' ? 'voice-e2e-webkit' : 'voice-e2e';
      out = resolve(ctx.cwd, (flags.out as string | undefined) ?? join('assets-local/review/app', evidence, sha));
      const run = (browser: Parameters<typeof voiceE2e>[0]) =>
        (target === 'executor' ? executorVoiceE2e : voiceE2e)(browser, {
          browser: engine,
          origin,
          api: apiUrl.replace(/\/$/, ''),
          internalToken: api.OGM_INTERNAL_TOKEN!,
          cookie: { name: qa.OGM_QA_SESSION_COOKIE_NAME!, value: qa.OGM_QA_SESSION_COOKIE! },
          out,
          deploymentSha: sha,
          stamp: `${sha.slice(0, 12)}-${Date.now().toString(36)}`,
          ...(voice.ELEVENLABS_API_KEY ? { usage: elevenLabsUsage(voice.ELEVENLABS_API_KEY) } : {}),
        });
      result = engine === 'webkit' ? await withWebkit(ctx, run) : await withBrowser(ctx, run);
      const current = await webDeploymentSha(origin);
      if (current !== sha) throw new Error(`web build changed during voice E2E from ${sha} to ${current}`);
      result.writeDeploymentVerdict?.(true);
    } catch (error) {
      ctx.err(`qa voice-e2e: ${(error as Error).message}`);
      return done(error instanceof CheckUnavailable ? EXIT.timeout : EXIT.failed);
    } finally {
      lock?.release();
    }
    const captureFailure = result.captureFailure ?? (!result.clip ? 'missing the run clip' : null);
    const stepsPassed =
      target === 'executor' ? executorVoiceStepsPassed(result.steps) : voiceE2eStepsPassed(result.steps);
    const ok = stepsPassed && !captureFailure;
    if (ctx.json) printJson(ctx, { ok, sha, out: relative(ctx.cwd, out) || '.', ...result });
    else {
      ctx.out(`web build ${sha}`);
      for (const step of result.steps) {
        ctx.out(`${step.name} ${step.ok ? `pass${step.detail ? `: ${step.detail}` : ''}` : `fail: ${step.failure}`}`);
        if (step.voiceErrors) ctx.out(`  voice service errors: ${step.voiceErrors.join(', ') || 'none'}`);
      }
      ctx.out(costLine(result.cost));
      ctx.out(`stills ${relative(ctx.cwd, out) || '.'}`);
      if (result.clip) ctx.out(`clip ${relative(ctx.cwd, result.clip)}`);
    }
    if (captureFailure) ctx.err(`qa voice-e2e: ${captureFailure}`);
    return done(ok ? EXIT.ok : EXIT.failed);
  },
};
