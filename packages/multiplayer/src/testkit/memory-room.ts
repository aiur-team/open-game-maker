import { MULTIPLAYER_VERSION, manifestProblems, type MultiplayerManifest } from '../manifest.js';
import type { Seat, SeatInfo } from '../seats.js';
import type { EndReason, Match } from '../session.js';
import { Connection, disconnect, type Member } from './connection.js';
import type { JoinAnswer, JoinOptions, Lab, LabOptions, LabPlayer } from './lab.js';
import { MemorySession, type RoomEvent, type RoomRequest, stepAt, type Timing } from './memory-session.js';
import { GOOD_LINK, type LinkQuality, randomFrom, VirtualClock } from './network.js';

const START_LEAD_MS = 500;
/** A pause lies this far ahead, so that everybody hears of it before they are past it. */
const PAUSE_LEAD_MS = 500;
const RESUME_LEAD_MS = 1_000;
const FRAME_MS = 1_000 / 60;
/** A device that says nothing for this long is away, although its connection is open. */
const SILENT_MS = 2_000;
const RESTART_MS = 2_000;

type SeatRow = { -readonly [Key in keyof SeatInfo]: SeatInfo[Key] };

/** The room in memory: the rules of the interface in their simplest form. It is not the live room. */
export class MemoryRoom implements Lab {
  private readonly clock = new VirtualClock();
  private readonly random: () => number;
  private readonly seats: SeatRow[];
  private readonly frames: { readonly frame: () => void; readonly player: LabPlayer | undefined }[] = [];
  private readonly asleep = new Set<LabPlayer>();
  private readonly waits = new Map<string, () => void>();
  private readonly tickets = new Map<number, { readonly wants: Member; readonly helper: Member }>();
  private members: Member[] = [];
  /** Whose seat it is, until it is given up. */
  private readonly owners = new Map<Seat, Member>();
  private match: Match | null = null;
  private lastEnd: EndReason = 'finished';
  private leader: Seat = 0;
  private leaderOverdue = false;
  private refusesNewcomers = false;
  private timing: Timing = { startAt: 0, floor: 0 };
  /** Who holds the match. `by: null` is the room, which waits for a missing player. */
  private pause: { by: Seat | null; step: number } | undefined;
  private count = 0;
  private nextFrameAt = FRAME_MS;
  /** While the server restarts, nobody gets through to it. */
  private downUntil = 0;

  constructor(
    private readonly manifest: MultiplayerManifest,
    private readonly options: LabOptions = {},
  ) {
    const problems = manifestProblems(manifest);
    if (problems.length > 0) throw new Error(`The manifest is not valid: ${problems.join('; ')}`);
    this.random = randomFrom(options.seed ?? 1);
    this.seats = Array.from({ length: manifest.seats.max }, (_, seat) => emptySeat(seat));
  }

  /* ------------------------------------------------------------------ the lab */

  onFrame(frame: () => void, player?: LabPlayer): void {
    this.frames.push({ frame, player });
  }

  async run(ms: number): Promise<void> {
    const until = this.clock.nowMs + ms;
    for (; this.nextFrameAt <= until; this.nextFrameAt += FRAME_MS) {
      this.clock.runTo(this.nextFrameAt);
      for (const { frame, player } of this.frames) if (!player || !this.asleep.has(player)) frame();
    }
    this.clock.runTo(until);
  }

  async join(name: string, { version = MULTIPLAYER_VERSION, link }: JoinOptions = {}): Promise<JoinAnswer> {
    if (version !== MULTIPLAYER_VERSION) return { ok: false, why: 'version-mismatch' };
    const { lateJoin } = this.manifest;
    if (this.match && (lateJoin === 'refuse' || this.refusesNewcomers)) return { ok: false, why: 'match-running' };
    const watches = this.match !== null && lateJoin === 'watch';
    const row = watches ? undefined : this.seats.find(({ status }) => status === 'empty');
    if (!watches && !row) return { ok: false, why: 'room-full' };
    if (row) Object.assign(row, { name, status: 'here' });

    const quality = link ?? this.options.link ?? GOOD_LINK;
    const session = new MemorySession({
      mySeat: row?.seat ?? null,
      manifest: this.manifest,
      clock: this.clock,
      link: quality,
      request: (request) => this.carry(member, request),
    });
    const member: Member = {
      seat: row?.seat ?? null,
      session,
      connection: this.connect(quality),
      here: true,
      offline: false,
      newest: new Map(),
      complete: true,
    };
    this.members.push(member);
    if (row) this.owners.set(row.seat, member);
    this.enter(member);
    return { ok: true, player: this.player(name, member) };
  }

  private connect(quality: LinkQuality): Connection {
    return new Connection(this.manifest, quality, this.clock, this.random);
  }

  private player(name: string, member: Member): LabPlayer {
    let stopListening = (): void => undefined;
    const player: LabPlayer = {
      name,
      session: member.session,
      cut: () => {
        const { connection } = member;
        member.offline = true;
        disconnect(member);
        member.session.lost();
        this.clock.after(connection.quality.delayMs, () => {
          if (member.connection === connection) this.away(member);
        });
      },
      restore: (link = member.connection.quality) => {
        member.offline = false;
        this.restore(member, link);
      },
      sleep: () => {
        if (this.asleep.has(player)) return;
        this.asleep.add(player);
        member.session.sleep();
        stopListening = this.clock.after(SILENT_MS + member.connection.quality.delayMs, () => {
          disconnect(member);
          this.away(member);
        });
      },
      wake: () => {
        if (!this.asleep.delete(player)) return;
        stopListening();
        member.session.wake();
        if (member.connection.open || member.coming) return;
        member.session.lost();
        if (!member.offline) this.restore(member, member.connection.quality);
      },
    };
    return player;
  }

  private restore(member: Member, link: LinkQuality): void {
    const connection = this.connect(link);
    disconnect(member);
    member.coming = connection;
    connection.up.reliable(() => this.arrive(member, connection));
  }

  private arrive(member: Member, connection: Connection): void {
    if (member.coming !== connection) return;
    const downMs = this.downUntil - this.clock.nowMs;
    if (downMs > 0) return void this.clock.after(downMs, () => this.arrive(member, connection));
    member.coming = undefined;
    this.away(member);
    member.connection = connection;
    member.session.useLink(connection.quality);
    if (this.members.includes(member)) this.back(member);
    else this.tell(member, { t: 'closed', why: 'room-closed' });
  }

  /** This room lives in memory only, so nobody finds it again. */
  async restart(): Promise<void> {
    const { members } = this;
    for (const name of [...this.waits.keys()]) this.stopWaiting(name);
    this.tickets.clear();
    this.owners.clear();
    this.members = [];
    this.match = null;
    this.pause = undefined;
    this.downUntil = this.clock.nowMs + RESTART_MS;
    for (const row of this.seats) Object.assign(row, emptySeat(row.seat));
    for (const member of members) {
      if (!member.connection.open) continue;
      disconnect(member);
      if (member.session.sleeps) continue;
      member.session.lost();
      this.restore(member, member.connection.quality);
    }
  }

  /* ------------------------------------------------------------------ requests */

  private carry(member: Member, request: RoomRequest): void {
    const { connection } = member;
    const arrive = () => this.handle(member, request);
    if (request.t === 'message' && request.newest) connection.up.loose(arrive);
    else connection.up.reliable(arrive);
  }

  private handle(member: Member, request: RoomRequest): void {
    if (request.t === 'copy') return this.match ? this.findCopy(member) : undefined;
    if (request.t === 'leave') return this.leave(member);
    const row = this.rowOf(member);
    if (!row || row.status !== 'here') return;
    switch (request.t) {
      case 'ready':
        row.ready = request.ready;
        return this.tellSeats();
      case 'opened':
        if (request.matchId !== this.match?.id || row.gameOpen) return;
        row.gameOpen = true;
        return this.tellSeats();
      case 'newcomers':
        if (request.matchId === this.match?.id && row.seat === this.leader) this.refusesNewcomers = request.refuse;
        return;
      case 'start':
        return this.start();
      case 'pause':
        return this.hold(row.seat);
      case 'resume':
        return this.release(row.seat);
      case 'end':
        return row.seat === this.leader ? this.end('finished') : undefined;
      case 'give-copy':
        return this.passCopy(member, request.ticket, request.data);
      case 'message':
        return this.relay(member, row.seat, request);
    }
  }

  private relay(member: Member, from: Seat, request: Extract<RoomRequest, { t: 'message' }>): void {
    const { channel, data, to, matchId, newest } = request;
    if (matchId !== this.match?.id) return;
    const { limits } = member.connection;
    const seat = to === 'leader' ? this.leader : to;
    if (limits.problem(channel, data.length) || !limits.take(channel, seat, this.clock.nowMs)) return;
    for (const other of this.members) {
      if (other === member || (seat !== 'others' && other.seat !== seat)) continue;
      if (newest) {
        const value = `${from} ${channel} ${newest.key}`;
        if (newest.order <= (other.newest.get(value) ?? 0)) continue;
        other.newest.set(value, newest.order);
      }
      const event: RoomEvent = { t: 'message', matchId, message: { from, channel, data: data.slice() } };
      if (newest) this.tellLoose(other, { ...event, newest: { key: newest.key, order: (this.count += 1) } });
      else this.tell(other, event);
    }
  }

  /* ------------------------------------------------------------------ the match */

  private start(): void {
    const here = this.seats.filter(({ status }) => status === 'here');
    if (this.match || here.length < this.manifest.seats.min || here.some(({ ready }) => !ready)) return;
    const seats = here.map(({ seat }) => seat);
    this.match = { id: `match-${(this.count += 1)}`, seed: Math.floor(this.random() * 2 ** 32), seats };
    this.leader = seats[0]!;
    this.leaderOverdue = false;
    this.refusesNewcomers = false;
    this.timing = { startAt: this.clock.nowMs + START_LEAD_MS, floor: 0 };
    for (const member of this.members) {
      member.complete = member.here;
      member.newest.clear();
      this.tellStart(member, false);
    }
  }

  private end(why: EndReason): void {
    if (!this.match) return;
    const matchId = this.match.id;
    this.match = null;
    this.lastEnd = why;
    this.pause = undefined;
    this.stopWaiting('leader');
    this.tickets.clear();
    for (const row of this.seats) {
      if (row.status === 'given-up') Object.assign(row, emptySeat(row.seat));
      row.ready = false;
      row.gameOpen = false;
    }
    for (const member of this.members) this.tell(member, { t: 'end', matchId, why });
    this.tellSeats();
  }

  private hold(by: Seat | null): void {
    if (!this.match || this.pause) return;
    const rate = this.manifest.play.stepsPerSecond;
    const step = stepAt(this.timing, this.clock.nowMs, rate) + Math.ceil((PAUSE_LEAD_MS * rate) / 1_000);
    this.pause = { by, step };
    this.timing = { ...this.timing, pausedAt: this.timing.startAt + (step * 1_000) / rate };
    for (const member of this.members) this.tell(member, { t: 'pause', step, by, timing: this.timing });
  }

  private release(seat: Seat): void {
    const by = this.pause?.by ?? null;
    if (!this.pause || by === null) return;
    const players = this.seats.filter(({ status }) => status === 'here' || status === 'away');
    if (seat !== by && players.length > 2 && this.seats[by]?.status === 'here') return;
    this.pause.by = null;
    this.goOnWhenComplete();
  }

  /** Ends the room's own pause once nobody is missing. A player's pause stays until a player ends it. */
  private goOnWhenComplete(): void {
    if (!this.pause || this.pause.by !== null || (this.waitsForMissing && this.somebodyIsAway)) return;
    const { step } = this.pause;
    const { pausedAt = 0, startAt } = this.timing;
    const at = Math.max(this.clock.nowMs, pausedAt) + RESUME_LEAD_MS;
    this.pause = undefined;
    this.timing = { startAt: startAt + at - pausedAt, floor: step };
    for (const member of this.members) this.tell(member, { t: 'resume', step, at, timing: this.timing });
  }

  private get waitsForMissing(): boolean {
    const { play } = this.manifest;
    return play.way === 'shared-steps' || play.whenPlayerAway === 'pause';
  }

  private get somebodyIsAway(): boolean {
    return this.seats.some((row) => row.status === 'away' && this.plays(row));
  }

  /* ------------------------------------------------------------------ coming and going */

  /** Brings a device up to date: a new one, or one that was away. */
  private enter(member: Member): void {
    if (member.seat !== null) this.tellSeats();
    else this.tell(member, this.seatsEvent());
    if (!this.match) return;
    const needsCopy = this.manifest.play.way === 'shared-steps';
    this.tellStart(member, needsCopy);
    if (this.pause) this.tell(member, { t: 'pause', ...this.pause, timing: this.timing });
    if (needsCopy) this.findCopy(member);
  }

  private away(member: Member): void {
    if (!member.here) return;
    member.here = false;
    member.complete = false;
    for (const [ticket, { wants, helper }] of [...this.tickets]) {
      if (wants !== member && helper !== member) continue;
      this.tickets.delete(ticket);
      if (helper === member) this.findCopy(wants);
    }
    const row = this.rowOf(member);
    if (row?.status !== 'here') return;
    row.status = 'away';
    row.gameOpen = false;
    this.tellSeats();
    this.wait(`seat ${row.seat}`, this.manifest.holdSeatSeconds, () => this.giveUp(row));
    if (!this.match) return;
    const { play } = this.manifest;
    if (play.way === 'one-leads' && row.seat === this.leader) {
      this.wait('leader', play.leaderAwaySeconds, () => {
        this.leaderOverdue = true;
        this.replaceLeader();
      });
    }
    if (this.waitsForMissing && this.plays(row)) this.hold(null);
  }

  private back(member: Member): void {
    const row = this.rowOf(member);
    if (member.seat !== null && !row) return this.tell(member, { t: 'closed', why: 'too-late' });
    member.here = true;
    this.tell(member, { t: 'connected', matchId: this.match?.id, lastEnd: this.lastEnd });
    if (row) {
      row.status = 'here';
      this.stopWaiting(`seat ${row.seat}`);
      if (row.seat === this.leader && !this.leaderOverdue) this.stopWaiting('leader');
      if (this.leaderOverdue) this.replaceLeader();
    }
    this.enter(member);
    this.goOnWhenComplete();
  }

  private leave(member: Member): void {
    const row = this.rowOf(member);
    this.away(member);
    this.members = this.members.filter((other) => other !== member);
    if (row?.status === 'away') this.giveUp(row);
  }

  private giveUp(row: SeatRow): void {
    this.stopWaiting(`seat ${row.seat}`);
    this.owners.delete(row.seat);
    if (!this.match) {
      Object.assign(row, emptySeat(row.seat));
      return this.tellSeats();
    }
    row.status = 'given-up';
    row.ready = false;
    this.tellSeats();
    if (!this.seats.some((other) => this.plays(other) && (other.status === 'here' || other.status === 'away')))
      return this.end('nobody-left');
    if (row.seat === this.leader) this.replaceLeader();
    if (this.pause?.by === row.seat) this.pause.by = null;
    this.goOnWhenComplete();
  }

  private replaceLeader(): void {
    const { play } = this.manifest;
    this.stopWaiting('leader');
    if (!this.match) return;
    if (play.way === 'one-leads' && play.whenLeaderLeaves === 'end-match') return this.end('leader-left');
    const next = this.seats.find((row) => row.status === 'here' && this.plays(row));
    this.leaderOverdue = next === undefined;
    if (!next || next.seat === this.leader) return;
    this.leader = next.seat;
    for (const member of this.members) this.tell(member, { t: 'leader', seat: next.seat });
  }

  /* ------------------------------------------------------------------ copies of a match */

  private findCopy(wants: Member): void {
    wants.complete = false;
    const able = this.members.filter((member) => member.seat !== null && member.complete && member !== wants);
    const helper = able.find(({ seat }) => seat === this.leader) ?? able[0];
    if (helper) {
      const ticket = (this.count += 1);
      this.tickets.set(ticket, { wants, helper });
      return this.tell(helper, { t: 'copy-wanted', ticket });
    }
    /* A watcher waits for the players. The first player who is back has as much as anybody can have. */
    if (wants.seat === null) return;
    this.tell(wants, { t: 'copy', data: null });
    this.isComplete(wants);
  }

  private passCopy(from: Member, ticket: number, data: Uint8Array): void {
    const wanted = this.tickets.get(ticket);
    if (wanted?.helper !== from) return;
    this.tickets.delete(ticket);
    this.tell(wanted.wants, { t: 'copy', data });
    this.isComplete(wanted.wants);
  }

  private isComplete(member: Member): void {
    member.complete = true;
    const asked = new Set([...this.tickets.values()].map(({ wants }) => wants));
    for (const other of this.members) if (other.here && !other.complete && !asked.has(other)) this.findCopy(other);
  }

  /* ------------------------------------------------------------------ small things */

  private rowOf(member: Member): SeatRow | undefined {
    return member.seat !== null && this.owners.get(member.seat) === member ? this.seats[member.seat] : undefined;
  }

  /** With shared steps, only who was there at the start plays. */
  private plays({ seat }: SeatRow): boolean {
    return this.manifest.play.way === 'one-leads' || this.match?.seats.includes(seat) === true;
  }

  private tellStart(member: Member, waitForCopy: boolean): void {
    if (!this.match) return;
    this.tell(member, { t: 'start', match: this.match, leader: this.leader, timing: this.timing, waitForCopy });
  }

  private tellSeats(): void {
    for (const member of this.members) this.tell(member, this.seatsEvent());
  }

  private seatsEvent(): RoomEvent {
    return { t: 'seats', seats: this.seats.map((row) => ({ ...row })) };
  }

  /** A device without a connection hears nothing: its line is closed. */
  private tell(member: Member, event: RoomEvent): void {
    member.connection.down.reliable(() => member.session.receive(event));
  }

  private tellLoose(member: Member, event: RoomEvent): void {
    member.connection.down.loose(() => member.session.receive(event));
  }

  private wait(name: string, seconds: number, then: () => void): void {
    this.stopWaiting(name);
    this.waits.set(name, this.clock.after(seconds * 1_000, then));
  }

  private stopWaiting(name: string): void {
    this.waits.get(name)?.();
    this.waits.delete(name);
  }
}

function emptySeat(seat: Seat): SeatRow {
  return { seat, name: '', status: 'empty', ready: false, gameOpen: false };
}
