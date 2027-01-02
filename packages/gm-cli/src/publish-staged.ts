import { EXIT, type GmContext } from './command.js';
import { printJson } from './context.js';

/** Says that the build is uploaded and no version yet: it waits for its check, or for `gm build release` (#4868). */
export function tellStaged(
  ctx: GmContext,
  held: boolean,
  { place, play, ...facts }: { buildId: string; place: string; play: string | undefined; [fact: string]: unknown },
): number {
  const { buildId } = facts;
  if (ctx.json) printJson(ctx, { state: 'done', ...facts, publishResult: 'pending', ...(held ? { held, play } : {}) });
  else if (held) {
    ctx.out(`built ${place}; held, no player has it`);
    ctx.out(`play ${play}`);
    ctx.out(`gm build release ${buildId}`);
  } else ctx.err(`build ${buildId} is staged and awaiting a passing release check`);
  return held ? EXIT.ok : EXIT.host;
}
