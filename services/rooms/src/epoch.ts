import { randomInt, randomUUID } from 'node:crypto';

import { LIMITS_V2, SIM_TICK_HZ } from '@ogm/contracts';

import { seatsSnapshot } from './seats.js';
import type { GameRoomState } from './state.js';

/*
 * The epoch and the tick the room can publish without simulating (#497 §3.3, D-N3-4).
 *
 * The tick is derived from the earlier of now and a scheduled `pausedAt`, less `startAt`. A resume shifts
 * `startAt` by the paused duration, so the derived tick freezes and continues
 * with no counter to reconcile. Nothing here runs a clock forward or steps a simulation.
 */

export type EpochClock = { startAt: number; pausedAt: number };
export type SeatReadiness = { userId: string; connected: boolean; ready: boolean; forfeited: boolean };

export function mintEpoch(input: { now: number; primarySeat: number; leadMs?: number; seed?: number }) {
  return {
    epoch: randomUUID(),
    startAt: input.now + (input.leadMs ?? LIMITS_V2.startLeadMs),
    pausedAt: 0,
    primarySeat: input.primarySeat,
    seed: input.seed ?? randomInt(0, 2 ** 32),
  };
}

export function tickAt(clock: EpochClock, now: number): number {
  const elapsed = (clock.pausedAt === 0 ? now : Math.min(now, clock.pausedAt)) - clock.startAt;
  return Math.max(0, Math.floor((elapsed * SIM_TICK_HZ) / 1_000));
}

export function pauseAt(clock: EpochClock, now: number): EpochClock {
  return { startAt: clock.startAt, pausedAt: now };
}

/** Shifts `startAt` by the paused duration so the tick after a resume continues from the paused one. */
export function resumeAt(clock: EpochClock, now: number): EpochClock {
  if (clock.pausedAt === 0) return clock;
  return { startAt: clock.startAt + (now - clock.pausedAt), pausedAt: 0 };
}

/** Every occupied, connected, non-forfeited seat is ready, and at least `minPlayers` (one, unless a game says more) such seats exist. */
export function canStart(seats: readonly SeatReadiness[], minPlayers = 1): boolean {
  const live = seats.filter((seat) => seat.userId !== '' && seat.connected && !seat.forfeited);
  return live.length >= Math.max(minPlayers, 1) && live.every((seat) => seat.ready);
}

/** Enough connected players for a match, ready or not: a forced start still needs them. */
export function hasMinPlayers(seats: readonly SeatReadiness[], minPlayers: number): boolean {
  return seats.filter((seat) => seat.userId !== '' && seat.connected && !seat.forfeited).length >= minPlayers;
}

/** A per-seat stream seed: `hash(sharedSeed, seat)`, always minted, so the room never reads a manifest. */
export function privateSeedFor(seed: number, seat: number): number {
  let mixed = (seed ^ Math.imul(seat + 1, 0x9e_37_79_b1)) >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85_eb_ca_6b) >>> 0;
  return (mixed ^ (mixed >>> 15)) >>> 0;
}

/** How far short of a prepared boundary a joining seat starts, so it reaches the boundary by running forward. */
const PREPARED_JOIN_MARGIN_MS = 1_000;

/**
 * What a page needs to play the match. `beforePause` places a seat joining a prepared pause short of the boundary, so it
 * runs up to that tick and acknowledges it like the others instead of starting past it and being sent away as late.
 * During the resume countdown it gets the resumed clock, which reaches the boundary exactly when every other seat resumes.
 */
export function startPayload(state: GameRoomState, mode: string, seat?: number, beforePause = false): object {
  let startAt = state.startAt;
  if (beforePause && state.matchResumeAt > 0) startAt = resumeAt(state, state.matchResumeAt).startAt;
  else if (beforePause) {
    startAt = resumeAt(state, Math.max(Date.now(), state.pausedAt)).startAt + PREPARED_JOIN_MARGIN_MS;
  }
  return {
    epoch: state.epoch,
    mode,
    startAt,
    seed: state.seed,
    primarySeat: state.primarySeat,
    seats: seatsSnapshot(state),
    ...(seat === undefined ? {} : { privateSeed: privateSeedFor(state.seed, seat) }),
  };
}
