import type { launch } from '@ogm/gm-verify';

export type QaBrowser = Awaited<ReturnType<typeof launch>>;
export type QaContext = Awaited<ReturnType<QaBrowser['newContext']>>;
export type QaPage = Awaited<ReturnType<QaContext['newPage']>>;
export type Pair<T> = [T, T];
export type Attack = { id: string; from: number; to: number };
/** `problems` are the journey's own fixed sentences and `facts` its measurements. Both reach the report as given. */
export type MatchEvidence = { attacks: Pair<Attack>; ended: Pair<boolean>; problems?: string[]; facts?: unknown };
export type MultiplayerJourney = {
  install(context: QaContext): Promise<void>;
  /** Seat both players through the game's own menus instead of the app's Invite. */
  enter?(pages: Pair<QaPage>, room: { url: string }): Promise<void>;
  /** Ready both players in the game's own lobby and press Start once. Needed with `enter`. */
  start?(pages: Pair<QaPage>): Promise<void>;
  play(pages: Pair<QaPage>, options: { match: number; reload: boolean }): Promise<MatchEvidence>;
  /** Leave the end screens for the next lobby in the same room. */
  rematch?(pages: Pair<QaPage>): Promise<void>;
};
