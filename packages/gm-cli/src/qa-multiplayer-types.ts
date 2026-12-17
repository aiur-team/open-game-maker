import type { launch } from '@ogm/gm-verify';

export type QaBrowser = Awaited<ReturnType<typeof launch>>;
export type QaContext = Awaited<ReturnType<QaBrowser['newContext']>>;
export type QaPage = Awaited<ReturnType<QaContext['newPage']>>;
export type Pair<T> = [T, T];
export type Attack = { id: string; from: number; to: number };
export type MatchEvidence = { attacks: Pair<Attack>; ended: Pair<boolean> };
export type MultiplayerJourney = {
  install(context: QaContext): Promise<void>;
  play(pages: Pair<QaPage>): Promise<MatchEvidence>;
};
