import type { ActionFrame, GameManifest, InputFrame, MultiplayerHooksV2, NetSeat, NetStart } from '@ogm/contracts';

import { encodeInputFrame } from '../input-codec.js';
import { MAX_INPUT_DELAY_TICKS, MIN_INPUT_DELAY_TICKS } from '../foundations/tick-inputs.js';

export interface PerSeatDiagnostics {
  epoch: string;
  tick: number;
  lateStartTicks: number;
  inputDelayTicks: number;
  inputGaps: number;
  lateInputs: number;
  localResponseMs: number;
  remoteUpdateMs: number;
  clockOffsetMs: number;
  clockResyncs: number;
  desyncs: number;
  recoveries: number;
  hardResyncs: number;
  desynced: boolean;
  stalls: number;
  outOfOrderSnapshots: number;
  dropped: number;
  oversized: number;
}

export interface PerSeatModeOptions {
  manifest: GameManifest;
  hooks: MultiplayerHooksV2;
  localSeat: number;
  diagnostics: PerSeatDiagnostics;
  send(type: string, payload: unknown): void;
  now(): number;
  pauseClock(): void;
  resumeClock(): void;
  resetClock(tick: number): void;
  recordEvent(kind: string, payload: unknown): void;
  emitSeats(seats: readonly NetSeat[]): void;
  emitStart(start: NetStart): void;
  warn?(message: string): void;
}

export function clampDelay(value: number): number {
  return Math.min(MAX_INPUT_DELAY_TICKS, Math.max(MIN_INPUT_DELAY_TICKS, Math.round(value)));
}

export function stamped(frame: InputFrame & { seat: number }): InputFrame & { playerIndex: number } {
  return { seq: frame.seq, tick: frame.tick, axes: frame.axes, buttons: frame.buttons, playerIndex: frame.seat };
}

export function seatRecord(seat: number): NetSeat {
  return {
    seat,
    userId: `local-${seat}`,
    name: `Player ${seat + 1}`,
    team: 0,
    connected: true,
    ready: true,
    forfeited: false,
    spectator: false,
  };
}

/** The sample repeats the newest one sent, so a shorter delay can drop it without losing a press. */
export function repeats(
  newest: InputFrame | undefined,
  local: ActionFrame | undefined,
  actions: GameManifest['inputs']['actions'],
): boolean {
  if (!local) return true;
  const now = encodeInputFrame(local, actions, 0);
  return newest?.buttons === now.buttons && newest.axes.join() === now.axes.join();
}

/** The lowest connected, occupied seat that still plays. */
export function electPrimary(seats: readonly NetSeat[]): number | null {
  const playing = seats.filter((seat) => seat.userId && seat.connected && !seat.forfeited && !seat.spectator);
  return playing.length === 0 ? null : Math.min(...playing.map(({ seat }) => seat));
}
