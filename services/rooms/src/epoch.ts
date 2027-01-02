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

/** The `net.resume` of a match that runs now. */
export function resumed(match: EpochClock & { epoch: string }): object {
  return { epoch: match.epoch, tick: tickAt(match, Date.now()), startAt: match.startAt };
}

/** At least `minPlayers` (one, unless a game says more) occupied, connected, non-forfeited seats exist, and each is ready unless forced. */
export function canStart(seats: readonly SeatReadiness[], minPlayers = 1, force = false): boolean {
  const live = seats.filter((seat) => seat.userId !== '' && seat.connected && !seat.forfeited);
  return live.length >= Math.max(minPlayers, 1) && (force || live.every((seat) => seat.ready));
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

/**
 * Where a running match stands, for a page that comes in. `stopTick` is the common tick a match with a barrier stops at;
 * a seated page of such a match that has not agreed on one yet is asked for its tick instead.
 */
export function matchNews(
  state: { epoch: string; startAt: number; pausedAt: number; matchResumeAt: number },
  stopTick: number | undefined,
  seated: boolean,
): [type: string, payload: object][] {
  const { epoch, startAt, pausedAt, matchResumeAt: at } = state;
  const now = Date.now();
  const news: [string, object][] = [];
  if (pausedAt === 0) {
    if (stopTick !== undefined && !seated) news.push(['net.pause.probe', { epoch }]);
  } else if (stopTick !== undefined) news.push(['net.pause.prepare', { epoch, tick: stopTick }]);
  else news.push(['net.pause', { epoch, tick: tickAt(state, now), startAt }]);
  if (stopTick !== undefined && at > 0 && !seated)
    news.push(['net.resume', { epoch, tick: stopTick, startAt: resumeAt(state, at).startAt, at }]);
  news.push(['net.tick', { epoch, serverTime: now, tick: tickAt(state, now) }]);
  return news;
}
