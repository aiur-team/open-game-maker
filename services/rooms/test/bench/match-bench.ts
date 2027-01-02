import { expect, vi } from 'vitest';

import type { GameRoomOptions } from '../../src/game-room.js';
import { BenchPage, FRAME_MS, requestFrame } from './bench-page.js';
import { BenchRoom } from './bench-room.js';

export { BenchPage };

/**
 * Whole matches on one virtual clock (#4008): the real room, the app's real room client and a game started by the real
 * SDK. Only the wires between them are made up. The test file has to mock `@ogm/iframe-bridge` with `./game-wire.js`.
 */
export function createMatchBench(options: Partial<GameRoomOptions> = {}) {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const startedAt = Date.now();
  vi.stubGlobal('performance', { now: () => Date.now() - startedAt, timeOrigin: startedAt });
  vi.stubGlobal('location', new URL('https://games.example.test/'));
  vi.stubGlobal('requestAnimationFrame', requestFrame);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  const server = new BenchRoom(options);
  const pages: BenchPage[] = [];

  /** Runs everybody for this long. */
  async function run(ms: number): Promise<void> {
    for (const end = Date.now() + ms; Date.now() < end;) {
      await vi.advanceTimersByTimeAsync(FRAME_MS / 2);
      server.tick();
      for (const page of pages) page.draw();
    }
  }

  /** With `deviceId` the page is that of a paired device. */
  async function open(userId: string, deviceId?: string): Promise<BenchPage> {
    const page = await new BenchPage(userId, (user) => server.connect(user, deviceId)).open();
    pages.push(page);
    return page;
  }

  return {
    room: server.room,
    run,
    open,
    /** The room notices that this connection is dead. */
    notices: server.drop.bind(server),
    /** He loads his page anew, and the new one is there a second later. */
    async reload(page: BenchPage, afterMs = 1_000): Promise<BenchPage> {
      pages.splice(pages.indexOf(page), 1);
      page.close();
      await run(afterMs);
      return open(page.userId);
    },
    /** The host starts, and everybody plays for this long. */
    async start(ms = 2_000): Promise<void> {
      await run(500);
      pages[0]!.client.send({ t: 'net.start.request', force: true });
      await run(1_000 + ms);
    },
    async until(what: string, done: () => boolean, limitMs: number): Promise<void> {
      for (const end = Date.now() + limitMs; !done() && Date.now() < end;) await run(FRAME_MS);
      expect(done(), what).toBe(true);
    },
    dispose(): void {
      for (const page of pages) page.close();
      server.room.onDispose();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
  };
}

/** The ticks from `since` on that both pages have played and that left them with different boards. */
export function differences(left: BenchPage, right: BenchPage, since = 0): number[] {
  const { history } = left.game;
  return [...history.keys()].filter(
    (tick) => tick >= since && right.game.history.has(tick) && history.get(tick) !== right.game.history.get(tick),
  );
}
