import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

import { loadEnv } from '@ogm/config';

import type { AppDeps } from '../app/types.js';
import { noteAttention } from '../builds/attention.js';
import type { GameRow } from '../games/games.js';
import { LOOK_AGAIN } from './first-build.js';
import type { PromotionContext } from './promotion-github.js';
import { approvedEdit, readPromotion, writePromotion, type Promotion } from './promotion-store.js';

/** Whether anybody plays a game now; `unknown` when nobody could say. */
export type PlayAnswer = 'nobody' | 'somebody' | 'unknown';
export type PlayCheck = (game: GameRow) => Promise<PlayAnswer>;

const ANSWER_MS = 60_000;
/** After this long the operator hears that an approved edit still waits. It goes on waiting. */
export const STILL_WAITS_MS = 2 * 60 * 60_000;

export const NOT_WAITING = { waitsFor: undefined, waitsSince: undefined, saidWaiting: undefined };

/**
 * Asks the host's own program, the one its release script asks, so both always get the same answer (#5324). It is called
 * with the game's id and short name. Exit 0: nobody plays. Exit 75: somebody does. Anything else, no program and no
 * answer within a minute: unknown.
 */
export const playCheck =
  (command?: string, answerMs = ANSWER_MS): PlayCheck =>
  (game) =>
    new Promise((resolve) => {
      if (!command) return resolve('unknown');
      // A group of its own, so a script that hangs in another program ends together with it. What it prints is not read.
      const child = spawn(command, [game.id, game.slug ?? ''], { cwd: homedir(), detached: true, stdio: 'ignore' });
      const timer = setTimeout(() => {
        resolve('unknown');
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          /* It ended by itself. */
        }
      }, answerMs);
      const answer = (code: number | null) => {
        clearTimeout(timer);
        resolve(code === 0 ? 'nobody' : code === LOOK_AGAIN ? 'somebody' : 'unknown');
      };
      child.once('error', () => answer(null));
      child.once('exit', answer);
    });

/**
 * Keeps an approved edit of a listed game waiting until nobody plays it. Undefined once it may go on. It is asked before
 * the edit is published, and again before production gets it (`holdForPlayers`), because the build takes a while. A new
 * game's first build never comes here: it goes to its maker's own draft.
 */
export async function waitForPlayers(
  ctx: Pick<PromotionContext, 'deps' | 'now' | 'plays'>,
  row: Promotion,
  game: GameRow,
): Promise<Partial<Promotion> | undefined> {
  if (game.visibility !== 'listed') return undefined;
  const answer = await ctx.plays(game).catch((): PlayAnswer => 'unknown');
  if (answer === 'nobody') return undefined;
  const waitsSince = row.waitsSince ?? new Date(ctx.now()).toISOString();
  const isLate = !row.saidWaiting && ctx.now() - Date.parse(waitsSince) >= STILL_WAITS_MS;
  if (isLate) {
    const why =
      answer === 'somebody' ? 'somebody plays' : 'nothing says whether somebody plays (OGM_PLAY_CHECK_COMMAND)';
    ctx.deps.log({ event: 'promotion_still_waits', gameId: game.id, ticket: row.ticket, answer });
    await noteAttention(ctx.deps, `an approved edit of ${game.slug} (#${row.ticket}) still waits: ${why}`);
  }
  return { waitsFor: answer, waitsSince, ...((isLate || row.saidWaiting) && { saidWaiting: true }) };
}

/** True while production may not have this build yet: it is an approved edit, and somebody may be playing the game. */
export async function holdForPlayers(deps: AppDeps, game: GameRow, buildId: string): Promise<boolean> {
  const edit = approvedEdit(deps.db, game.id, buildId);
  if (!edit) return false;
  const { OGM_PLAY_CHECK_COMMAND: command } = loadEnv('api', {
    OGM_PLAY_CHECK_COMMAND: { kind: 'path', required: false },
  });
  const waits = await waitForPlayers({ deps, now: Date.now, plays: playCheck(command || undefined) }, edit, game);
  // The promotion may have moved on meanwhile.
  const now = readPromotion(deps.db, game.id, edit.ticket);
  if (now) writePromotion(deps.db, { ...now, ...NOT_WAITING, ...waits });
  return waits !== undefined;
}
