import type { Release } from '@ogm/contracts/browser';

/** Where the newest release stands with players, when they play on another server than this one (core #4519). */
export type PlayersVersion = {
  /** The version players have. */
  version?: string;
  /** `held`: somebody went back from it on the players' server. `here`: this game's versions stay on this server. */
  state: 'live' | 'saving' | 'retrying' | 'held' | 'here';
  reason?: 'unreachable' | 'files' | 'refused' | 'unknown_version' | 'unchecked';
};

type Status = { tone: 'done' | 'work' | 'wait'; label: string };

/** The mark of one release. Without a second server the live one is what players have. */
export function playersStatus(
  players: PlayersVersion | undefined,
  release: Pick<Release, 'version'>,
  published: boolean,
): Status | undefined {
  if (players === undefined) return published ? { tone: 'done', label: 'Live' } : undefined;
  if (players.state === 'here') return undefined;
  if (release.version === players.version) return { tone: 'done', label: 'Live' };
  if (!published) return undefined;
  if (players.state === 'saving') return { tone: 'work', label: 'Saving for players…' };
  return { tone: 'wait', label: 'Not with players' };
}

const PROBLEMS: Record<NonNullable<PlayersVersion['reason']>, string> = {
  unreachable: 'The players’ server doesn’t answer. Trying again.',
  files: 'Some files didn’t arrive. Trying again.',
  refused: 'The players’ server refused it. Trying again.',
  unchecked: 'Held: it has not passed the check with touch, mouse, keyboard and controller.',
  unknown_version: 'Players have a version that is unknown here.',
};

/** Why players do not have the newest release yet. */
export function playersProblem(players: PlayersVersion | undefined): string | undefined {
  if (players?.state === 'retrying') return PROBLEMS[players.reason ?? 'refused'];
  if (players?.state !== 'held') return undefined;
  return players.reason ? PROBLEMS[players.reason] : 'Players were put back to an earlier version.';
}
