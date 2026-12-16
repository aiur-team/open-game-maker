import { execFile } from 'node:child_process';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import type { checkReviewPlay } from '@ogm/gm-verify';
import { EXIT, qaAppOrigin, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';

const signin = fileURLToPath(new URL('../../../../../ops/bin/ogm-qa-signin', import.meta.url));
const exec = promisify(execFile);

async function retryAsQa(ctx: GmContext, url: string, target: URL, check: typeof checkReviewPlay, saveTo?: string) {
  const env = { ...ctx.env, OGM_ENV_DIR: ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env') };
  try {
    if (target.username || target.password || target.origin !== qaAppOrigin(env)) return;
  } catch {
    return;
  }

  // Stage next to a caller-owned QA file so rename publishes the full state on the same filesystem.
  const sibling = saveTo ? await mkdtemp(join(dirname(saveTo), '.ogm-review-play-')).catch(() => undefined) : undefined;
  let directory = sibling;
  let state: string;
  try {
    try {
      directory ??= await mkdtemp(join(tmpdir(), 'ogm-review-play-'));
      state = join(directory, 'storage.json');
      await exec(process.execPath, [signin, '--role', 'qa', '--origin', target.origin, '--out', state], {
        env,
        timeout: 35_000,
      });
    } catch {
      ctx.err('qa review-play: could not renew the QA session on the local API host');
      return;
    }
    const result = await check(url, state, undefined, { requireQa: true });
    if (
      saveTo &&
      result.sessionRole === 'qa' &&
      !result.failure?.startsWith('session_') &&
      result.failure !== 'qa_role_required'
    ) {
      const saved =
        sibling &&
        (await rename(state, saveTo).then(
          () => true,
          () => false,
        ));
      if (!saved) ctx.err('qa review-play: could not save the refreshed QA storage state');
    }
    return result;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

export const command: GmCommand = {
  name: 'qa review-play',
  summary: 'check a review Play URL for 60 seconds in iPhone-size WebKit',
  usage: '<url> [--storage-state <file>] [--require-qa | --require-session]',
  example:
    "qa review-play 'https://preview.example/g/game/review-play-test?preview=123&build=preview-aabbccdd-0000-0000-0000-000000000000' --require-qa --storage-state qa.json",
  flags: {
    'storage-state': { type: 'string', help: 'Playwright signed-in storage state' },
    'require-qa': { type: 'boolean', help: 'verify the read-only QA role and renew its session on the QA host' },
    'require-session': { type: 'boolean', help: 'require a verified signed-in session' },
  },
  async run(ctx, args, flags) {
    const url = args[0] ?? '';
    const target = URL.parse(url);
    if (args.length !== 1 || !target || !['https:', 'http:'].includes(target.protocol))
      throw new UsageError('one HTTP(S) Play URL is required', 'gm help qa review-play');
    const verify = await import('@ogm/gm-verify');
    const slot = await verify.acquireSlot({ runtimeDir: ctx.config.runtimeDir });
    try {
      const state = flags['storage-state'] as string | undefined;
      const options =
        flags['require-qa'] === true
          ? { requireQa: true }
          : flags['require-session'] === true
            ? { requireSession: true }
            : undefined;
      let result = options
        ? await verify.checkReviewPlay(url, state, undefined, options)
        : await verify.checkReviewPlay(url, state);
      const managedState = join(ctx.home ?? homedir(), '.config', 'ogm', 'qa', 'storage.json');
      const expiredDefaultState =
        result.failure === 'session_expired' &&
        !options &&
        !target.pathname.startsWith('/live/') &&
        state &&
        resolve(ctx.cwd, state) === managedState;
      const needsQaSession =
        options?.requireQa &&
        (result.failure === 'session_expired' ||
          result.failure === 'session_missing' ||
          result.failure === 'qa_role_required');
      if (expiredDefaultState || needsQaSession) {
        // A verified session for another role may still serve an editor-only live check.
        const customState =
          needsQaSession && state && result.failure !== 'qa_role_required' ? resolve(ctx.cwd, state) : undefined;
        const saveTo = customState === managedState ? undefined : customState;
        result = (await retryAsQa(ctx, url, target, verify.checkReviewPlay, saveTo)) ?? result;
      }
      if (ctx.json) printJson(ctx, result);
      else {
        ctx.out(`${result.verdict}: ${result.reason ?? 'iPhone WebKit survived 60 seconds'}`);
        if (result.scenarioUnchecked) ctx.out(result.scenarioUnchecked);
      }
      return result.verdict === 'pass' ? EXIT.ok : EXIT.failed;
    } finally {
      slot.release();
    }
  },
};
