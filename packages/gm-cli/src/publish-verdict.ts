import { spawn } from 'node:child_process';
import { join } from 'node:path';

import { playedInputs } from './input-check-host.js';

type Verdict = { publishResult?: unknown; skipReason?: unknown };
type Build = {
  api: string;
  token: string;
  coreRoot: string;
  gameId: string;
  buildId: string;
  env: Record<string, string | undefined>;
};
type Log = { err: (line: string) => void };

/** Plays the build for the release check, on hosts that have it switched on. */
function releaseCheck(ctx: Log, { api, coreRoot, gameId, buildId, env }: Build): Promise<Verdict> {
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      [
        join(coreRoot, 'ops/bin/ogm-qa-release-check.ts'),
        '--repo',
        coreRoot,
        '--api',
        api,
        '--game',
        gameId,
        '--build',
        buildId,
      ],
      {
        cwd: coreRoot,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4_000_000,
      },
    );
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      ctx.err(chunk.trimEnd());
    });
    const pending = { publishResult: 'pending' };
    child.once('error', () => done(pending));
    /* A browser the check left behind holds these pipes open after it, and 'close' waits for them (#4794). */
    child.once('exit', () => {
      const release = setTimeout(() => [child.stdout, child.stderr].forEach((pipe) => pipe.destroy()), 2_000);
      child.once('close', () => clearTimeout(release));
    });
    child.once('close', (code) => {
      try {
        const result = code === 0 ? JSON.parse(output) : null;
        if (['published', 'skipped', 'failed'].includes(result?.publishResult)) {
          done({
            publishResult: result.publishResult,
            ...(result.skipReason === 'private' ? { skipReason: 'private' } : {}),
          });
        } else done(pending);
      } catch {
        done(pending);
      }
    });
  });
}

/**
 * What became of an uploaded build. The API plays it itself, every way a player can, and makes the release when it
 * passed (#4531); a private game's players get it then as well.
 */
export async function publishVerdict(ctx: Log, answer: Verdict, build: Build) {
  const { publishResult, skipReason } = answer;
  const inputs =
    publishResult === 'pending' || skipReason === 'private'
      ? await playedInputs(ctx, build, build.gameId, build.buildId)
      : undefined;
  let verdict: Verdict = { publishResult, skipReason };
  if (inputs?.state === 'failed') verdict.publishResult = 'failed';
  else if (publishResult === 'pending' && inputs?.publishResult) verdict.publishResult = inputs.publishResult;
  if (verdict.publishResult === 'pending' && (!inputs || inputs.state === 'passed'))
    verdict = await releaseCheck(ctx, build);
  const refusal = (slug: string) =>
    [
      `${inputs?.state === 'failed' ? 'input' : 'release'} check failed for ${slug} build ${build.buildId}`,
      ...(inputs?.errors ?? []).map((line) => `  ${line}`),
    ].join('\n');
  return { answer: verdict, refusal };
}
