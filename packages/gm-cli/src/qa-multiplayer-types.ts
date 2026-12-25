import type { launch } from '@ogm/gm-verify';

export type QaBrowser = Awaited<ReturnType<typeof launch>>;
export type QaContext = Awaited<ReturnType<QaBrowser['newContext']>>;
export type QaPage = Awaited<ReturnType<QaContext['newPage']>>;
export type Pair<T> = [T, T];
export type Attack = { id: string; from: number; to: number };
/** `problems` are the journey's own fixed sentences and `facts` its measurements. Both reach the report as given. */
export type MatchEvidence = { attacks: Pair<Attack>; ended: boolean[]; problems?: string[]; facts?: unknown };
/** Everyone in the room, and where this machine's players start among them: another machine may run the rest. */
export type Seating = { players: number; first: number };
export type MultiplayerJourney = {
  install(context: QaContext): Promise<void>;
  /**
   * Seat these players through the game's own menus instead of the app's Invite. Without a `code` the first of them
   * creates the room and hands its code to `share`.
   */
  enter?(
    pages: QaPage[],
    room: { url: string; first: number; code?: string; share(code: string): void },
  ): Promise<void>;
  /**
   * Ready these players in the game's own lobby; the host then presses Start once. Needed with `enter` and for a game
   * that shows its own lobby after the app's Invite too (`lobbyInGame`).
   */
  start?(pages: QaPage[], room: { players: number; host: boolean }): Promise<void>;
  play(pages: QaPage[], options: Seating & { match: number; reload: boolean }): Promise<MatchEvidence>;
  /** Leave the end screens for the next lobby in the same room. */
  rematch?(pages: QaPage[]): Promise<void>;
};
