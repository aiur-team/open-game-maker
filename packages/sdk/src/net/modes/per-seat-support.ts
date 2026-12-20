import type { GameManifest, InputFrame, MultiplayerHooksV2, NetSeat, NetStart } from '@ogm/contracts';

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
