import type { Message } from '../channels.js';
import type { MultiplayerManifest } from '../manifest.js';
import type { SessionEvents } from '../session.js';
import type { LabPlayer } from './lab.js';

export const HOLD_SECONDS = 10;
export const LEADER_SECONDS = 2;

/** Where one leads, with one channel of each kind. */
export const manifest: MultiplayerManifest = {
  version: 1,
  seats: { min: 2, max: 3 },
  play: {
    way: 'one-leads',
    stepsPerSecond: 60,
    snapshotsPerSecond: 20,
    whenLeaderLeaves: 'hand-over',
    leaderAwaySeconds: LEADER_SECONDS,
    whenPlayerAway: 'play-on',
  },
  lateJoin: 'refuse',
  holdSeatSeconds: HOLD_SECONDS,
  channels: {
    hits: { delivery: 'reliable-ordered', maxBytes: 8, perSecond: 60 },
    places: { delivery: 'newest-wins', maxBytes: 8, perSecond: 60 },
  },
};

export function record<Name extends keyof SessionEvents>({ session }: LabPlayer, name: Name): SessionEvents[Name][] {
  const events: SessionEvents[Name][] = [];
  session.on(name, (event) => events.push(event));
  return events;
}

export const values = (messages: readonly Message[]) => messages.map(({ data }) => data[0]! * 256 + data[1]!);
export const numbered = (value: number) => Uint8Array.of(value >> 8, value & 255);
