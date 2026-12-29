import type { ChannelSpec } from './channels.js';

/** The version of this interface. Players whose versions differ do not get into one room. */
export const MULTIPLAYER_VERSION = 1;

/** The live room's step rate. A manifest declares its rate, but no other is allowed until the room can run one. */
const STEPS_PER_SECOND = 60;

/** Channel names that start with this belong to the module. */
export const MODULE_CHANNEL_PREFIX = '$';

/** Only inputs travel. Every device works out the same match, so it waits for every player's input. */
export interface SharedStepsPlay {
  readonly way: 'shared-steps';
  readonly stepsPerSecond: number;
  /** An input counts this many steps after it was made, which hides the way it travels. */
  readonly inputDelaySteps: number;
}

/** One player's device owns the state and sends snapshots. The others show them. */
export interface OneLeadsPlay {
  readonly way: 'one-leads';
  readonly stepsPerSecond: number;
  readonly snapshotsPerSecond: number;
  /** `hand-over`: another device goes on from the last snapshot. `end-match`: the match ends and says why. */
  readonly whenLeaderLeaves: 'hand-over' | 'end-match';
  /** How long the leader may be away before that happens. Nothing moves meanwhile, so keep it short. */
  readonly leaderAwaySeconds: number;
  /** What a missing player who does not lead does to the others. Shared steps always pause. */
  readonly whenPlayerAway: 'play-on' | 'pause';
}

export type Play = SharedStepsPlay | OneLeadsPlay;

/** The `multiplayer` section of a game's manifest. */
export interface MultiplayerManifest {
  readonly version: typeof MULTIPLAYER_VERSION;
  readonly seats: { readonly min: number; readonly max: number };
  readonly play: Play;
  /**
   * What somebody gets who comes while a match runs: nothing, a view of it, or a seat in it. Shared steps cannot offer a
   * seat, because every device would have to agree on the step from which it waits for the newcomer.
   */
  readonly lateJoin: 'refuse' | 'watch' | 'play';
  /** How long the seat of a player waits who lost the connection. */
  readonly holdSeatSeconds: number;
  /** The game's own channels. The module adds its own for inputs, snapshots and checks. */
  readonly channels: Readonly<Record<string, ChannelSpec>>;
}

/** Everything that is wrong with a manifest, in words for the person who writes it. Empty means it is good. */
export function manifestProblems(manifest: MultiplayerManifest): string[] {
  const problems: string[] = [];
  const need = (good: boolean, problem: string) => {
    if (!good) problems.push(problem);
  };
  const { seats, play, channels } = manifest;
  need(manifest.version === MULTIPLAYER_VERSION, `version must be ${MULTIPLAYER_VERSION}`);
  need(whole(seats.min, 1, seats.max), 'seats.min must be a whole number from 1 to seats.max');
  need(whole(seats.max, 1, 8), 'seats.max must be a whole number from 1 to 8');
  need(play.stepsPerSecond === STEPS_PER_SECOND, `play.stepsPerSecond must be ${STEPS_PER_SECOND}`);
  need(manifest.holdSeatSeconds > 0, 'holdSeatSeconds must be above 0');
  if (play.way === 'shared-steps') {
    need(whole(play.inputDelaySteps, 0, 30), 'play.inputDelaySteps must be a whole number from 0 to 30');
    need(manifest.lateJoin !== 'play', "lateJoin 'play' needs the way 'one-leads'");
  } else {
    need(
      play.snapshotsPerSecond > 0 && play.snapshotsPerSecond <= play.stepsPerSecond,
      'play.snapshotsPerSecond must be above 0 and at most play.stepsPerSecond',
    );
    need(play.leaderAwaySeconds >= 0, 'play.leaderAwaySeconds must not be negative');
    need(
      play.leaderAwaySeconds <= manifest.holdSeatSeconds,
      'play.leaderAwaySeconds must not be longer than holdSeatSeconds',
    );
  }
  for (const [name, channel] of Object.entries(channels)) {
    need(
      !name.startsWith(MODULE_CHANNEL_PREFIX),
      `channel ${name}: names with ${MODULE_CHANNEL_PREFIX} are the module's`,
    );
    need(whole(channel.maxBytes, 1, 65_536), `channel ${name}: maxBytes must be a whole number from 1 to 65536`);
    need(whole(channel.perSecond, 1, 120), `channel ${name}: perSecond must be a whole number from 1 to 120`);
  }
  return problems;
}

function whole(value: number, from: number, to: number): boolean {
  return Number.isInteger(value) && value >= from && value <= to;
}
