import { fileURLToPath } from 'node:url';

import { parseReplay, replaySession, type ReplayRunnerHooks, type ReplayRunnerResult } from '@gm/host';

import { hostFrameUrl, launch, openGame } from './browser.js';
import { pageExceededMemory } from './browser-scope.js';
import { serveStatic } from './server.js';

export { replaySession } from '@gm/host';
export type SessionReplayHooks = ReplayRunnerHooks;
export type SessionReplayResult = ReplayRunnerResult;

export async function replaySessionBuild(
  input: unknown,
  options: { dist: string; software?: boolean },
): Promise<SessionReplayResult> {
  const replay = parseReplay(input);
  if (!replay.meta.replayable) throw new Error('replay is marked non-replayable');
  const server = await serveStatic(options.dist, { game: true });
  const shell = await serveStatic(fileURLToPath(new URL('./shell/', import.meta.url)));
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  let game: Awaited<ReturnType<typeof openGame>> | undefined;
  try {
    const target = new URL(server.url);
    target.searchParams.set('seed', String(replay.meta.seed));
    target.searchParams.set('replay', '1');
    target.searchParams.set('replayMode', '1');
    const host = hostFrameUrl(shell.url, target.href, 'mobile', replay.meta.game);
    browser = await launch(options.software ?? false);
    game = await openGame(browser, host, {
      viewport: 'phone',
      tier: 'mobile',
      contextOptions: {
        viewport: {
          width: replay.meta.device.w || 390,
          height: replay.meta.device.h || 844,
        },
        deviceScaleFactor: replay.meta.device.dpr,
      },
    });
    const result = await replaySession(replay, game.hooks);
    if (await pageExceededMemory(browser)) throw new Error('page exceeded 4 GB');
    return result;
  } catch (error) {
    if (browser && (await pageExceededMemory(browser))) throw new Error('page exceeded 4 GB', { cause: error });
    throw error;
  } finally {
    await game?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await shell.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}
