import { CloseCode, Room, type Client } from '@colyseus/core';
import {
  JoinOptionsSchema,
  LIMITS,
  LIMITS_V2,
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_V1,
  SIM_TICK_HZ,
  PresenceSchema as ContractPresenceSchema,
  RoomClientMessageSchema,
  type NetClientMessage,
  type RoomClientMessage,
  type RoomGrant,
  type RoomStateV2,
  type TeamPolicy,
} from '@ogm/contracts';
import { RateTable, validateDesignTx, validateInputFrame, verifyGrant, zeroPrivatePresence } from '@ogm/room-protocol';

import { deviceRefusal, heldByDevice, isDeviceRevoked, markDeviceRevoked } from './device-grant.js';
import { clientGrant, rejection, sendDesign } from './room-errors.js';
import { canStart, matchNews, mintEpoch, resumeAt, startPayload, tickAt } from './epoch.js';
import { KeptSeats, onlySeatOf } from './kept-seats.js';
import { AwayVote } from './away-vote.js';
import { awayFromAll, isLeftBehind } from './left-behind.js';
import { awayToGiveUp, awayTooLong, type EndReason, postEnded, rejoinWaitMs, roomTimings } from './lifecycle.js';
import { type RoomTimings, shortWaitMs } from './lifecycle.js';
import { isGamesUrl, normalizePayload, payloadOf, restamp, withoutType } from './messages.js';
import { recordDropped } from './metrics.js';
import { roomRecipients, sessionsOf } from './recipients.js';
import type { DropCode } from './routing.js';
import {
  attachSession,
  bindUser,
  electPrimary,
  forfeit,
  freeSeat,
  isFree,
  markOffline,
  markOnline,
  nobodyPlays,
  releaseForfeited,
  connectedUsers,
  seatOfUser,
  pauserOf,
  seatsSnapshot,
  syncMembersFromSeats,
  teamOf,
  youIn,
} from './seats.js';
import {
  DraftState,
  GameRoomState,
  MembershipState,
  type SeatState,
  createRoomState,
  freePlayerIndex,
  roomStateJson,
  setPresence,
} from './state.js';
import { RATE_LIMITS, Violations } from './rate-limits.js';
import { SilentSeats } from './silent-seats.js';

const liveRooms = new Map<string, GameRoom>();
/** How long a probed seat may stay silent before the pause falls back to the room's tick (no SDK answers slower). */
const MATCH_PROBE_TIMEOUT_MS = 2_000;

export type RuntimeOptions = {
  grantSecret: string;
  internalSecret: string;
  apiInternalUrl: string;
  gamesOrigin: string;
  timings: RoomTimings;
  fetchFn: typeof fetch;
};

export type GameRoomOptions = {
  gameId: string;
  branchId: string;
  buildId: string;
  ownerId: string;
  maxPlayers: number;
  minPlayers?: number;
  initialPhase?: 'editing' | 'playing';
  /** `1` = the v1 editor relay; `2` = seats, teams, epochs and routing (#497 §4.2). Default 1. */
  protocol?: 1 | 2;
  /** Teams: `'none'` (every seat team 0) or `'alternate'` (seat n → team n % 2). */
  teams?: TeamPolicy;
  /** `'on'` admits a join past `maxPlayers` as a spectator with no seat and no authority. */
  spectators?: 'off' | 'on';
  /** Pause the epoch for every seat while a seat's rejoin window is open. Default true. */
  pauseOnDisconnect?: boolean;
  /** Opaque client-computed ruleset pin; `''` disables the join comparison. */
  rulesetHash?: string;
  /** N1's `AuthorityMode`, relayed to clients in `net.start` as an opaque string. Default `'host'`. */
  mode?: string;
  /** Test seam for the fixed start lead; clamped to 500..5000 ms. */
  startLeadMs?: number;
  timings?: Partial<RoomTimings>;
  runtime?: RuntimeOptions;
};

type ForcedLeave = 'kick' | 'rate' | 'revoked';

export class GameRoom extends Room<{ state: GameRoomState }> {
  /** Internal API: compare a reused room without granting additional access. */
  optionsForReuse() {
    if (this.ending) return null;
    const ownerCannotRejoin = this.isV2 && this.kept.refusal(this.state.ownerId, this.matchLateUsers) !== undefined;
    return {
      protocol: this.state.protocol,
      mode: this.authorityMode,
      teams: this.teamsPolicy,
      spectators: this.spectatorsPolicy,
      pauseOnDisconnect: this.pauseOnDisconnect,
      rulesetHash: this.state.rulesetHash,
      ...(ownerCannotRejoin ? { ownerCanRejoin: false } : {}),
    };
  }
  readonly droppedCounts: Record<string, number> = Object.create(null) as Record<string, number>;

  private runtime!: RuntimeOptions;
  private timings!: RoomTimings;
  private readonly rates = new RateTable();
  private readonly violations = new Violations();
  private readonly revokedJtis = new Set<string>();
  private readonly revokedUsers = new Set<string>();
  private readonly invalidatedUsers = new Map<string, number>();
  private readonly forcedLeaves = new Map<string, ForcedLeave>();
  private readonly lastSeenRev = new Map<string, number>();
  private readonly readyUsers = new Set<string>();
  private previousPhase: GameRoomState['phase'] = 'editing';
  private initialPhase: 'editing' | 'playing' = 'editing';
  private idleTimer?: { clear(): void };
  private ending = false;
  private teamsPolicy: TeamPolicy = 'none';
  private spectatorsPolicy: 'off' | 'on' = 'off';
  private pauseOnDisconnect = true;
  private authorityMode = 'host';
  /** Kept out of the synced state: a field there shifts the ones after it for a client of another version. */
  private minPlayers = 1;
  private startLeadMs: number = LIMITS_V2.startLeadMs;
  private readonly rejoinTimers = new Map<number, { clear(): void }>();
  private kept!: KeptSeats;
  private tickTimer?: { clear(): void };
  private silence!: SilentSeats;
  private matchResumeTimer?: { clear(): void };
  private matchProbeTimer?: { clear(): void };
  private readonly matchPauseAcks = new Set<string>();
  /** Players who left the page, and since when. Each holds the pause until he resumes. */
  private readonly matchAwayHolds = new Map<string, number>();
  /** Those of them whose connection broke while they played: they are back as soon as it is. */
  private readonly matchLostUsers = new Set<string>();
  private awayVote!: AwayVote;
  /** Who paused the match from the menu, and when. Such a pause ends only with a Resume or a vote. */
  private matchMenuPause?: { userId: string; at: number };
  private readonly matchPausePositions = new Map<string, number>();
  private matchProbeAt = 0;
  private matchProbedAgain = false;
  private readonly matchLateUsers = new Set<string>();
  private matchPauseTick = 0;
  private matchResumeRequested = false;
  private matchEpochPausePending = false;
  private matchUsesBarrier = false;
  /** Routing refusals by `DropCode`, beside `droppedCounts` (which counts by message type). */
  readonly seatDrops: Record<string, number> = Object.create(null) as Record<string, number>;

  async onAuth(_client: Client, rawOptions: unknown): Promise<RoomGrant> {
    const options = JoinOptionsSchema.safeParse(rawOptions);
    if (!options.success) rejection({ code: 'GRANT_INVALID' }, 401);

    const tokenResult = await verifyGrant(options.data.grant, this.runtime.grantSecret);
    if (!tokenResult.ok) rejection({ code: tokenResult.code }, 401);
    const grant = tokenResult.grant;
    if (
      grant.roomId !== this.roomId ||
      grant.gameId !== this.state.pin.gameId ||
      (grant.sub === this.state.ownerId) !== (grant.role === 'owner')
    ) {
      rejection({ code: 'GRANT_INVALID' }, 401);
    }
    if (options.data.protocol !== this.state.protocol) rejection({ code: 'PROTOCOL_MISMATCH' }, 409);
    if (this.isRevoked(grant)) rejection({ code: 'GRANT_REVOKED' }, 403);
    if (this.ending) rejection({ code: 'ROOM_ENDED' }, 410);
    const refused = deviceRefusal(grant, options.data.buildId, {
      buildId: this.state.pin.buildId,
      matchRoom: this.isV2 && this.initialPhase === 'playing' && this.state.phase === 'playing',
    });
    if (refused === 'GRANT_INVALID') rejection({ code: refused }, 401);
    if (refused === 'BUILD_MISMATCH') rejection({ code: refused, expected: this.state.pin.toJSON() }, 409);
    if (options.data.buildId !== this.state.pin.buildId && options.data.buildId !== this.state.draft?.buildId) {
      rejection(
        {
          code: 'BUILD_MISMATCH',
          expected: this.state.pin.toJSON(),
        },
        409,
      );
    }
    if (this.isV2) {
      this.evaluateV2Join(options.data, grant);
      return grant;
    }
    if (!this.state.members.has(grant.sub) && this.state.members.size >= this.state.maxPlayers) {
      rejection({ code: 'ROOM_FULL', max: this.state.maxPlayers }, 429);
    }
    return grant;
  }

  /**
   * Only evaluates: a rejected join must not consume a seat, because Colyseus may run `onAuth` for a join
   * that never completes (#497 §3.2). `onJoin` commits the assignment.
   */
  private evaluateV2Join(options: { seat?: number; rulesetHash?: string }, grant: RoomGrant): void {
    const refused = this.kept.joinRefusal(grant.sub, options, this.matchLateUsers, this.spectatorsPolicy === 'on');
    if (refused) rejection(refused.why, refused.status);
  }

  onCreate(options: GameRoomOptions): void {
    if (options.runtime === undefined) throw new Error('rooms runtime options are required');
    this.runtime = options.runtime;
    this.timings = roomTimings({ ...options.runtime.timings, ...options.timings });
    this.silence = new SilentSeats(this.timings);
    const maxPlayers = Math.min(Math.max(Math.floor(options.maxPlayers), 1), LIMITS.maxPlayersCeiling);
    this.minPlayers = Math.min(Math.max(options.minPlayers ?? 1, 1), maxPlayers);
    this.autoDispose = false;
    this.maxClients = 128;
    this.patchRate = 20;
    this.teamsPolicy = options.teams ?? 'none';
    this.spectatorsPolicy = options.spectators ?? 'off';
    this.pauseOnDisconnect = options.pauseOnDisconnect ?? true;
    this.authorityMode = options.mode ?? 'host';
    this.initialPhase = options.initialPhase ?? 'editing';
    const lead = options.startLeadMs;
    this.startLeadMs = lead === undefined ? LIMITS_V2.startLeadMs : Math.min(Math.max(lead, 500), 5_000);
    this.setState(
      createRoomState({
        pin: { gameId: options.gameId, branchId: options.branchId, buildId: options.buildId },
        ownerId: options.ownerId,
        maxPlayers,
        initialPhase: this.initialPhase,
        protocol: options.protocol ?? PROTOCOL_VERSION_V1,
        teams: this.teamsPolicy,
        rulesetHash: options.rulesetHash ?? '',
      }),
    );
    this.awayVote = new AwayVote(this.state, this.matchAwayHolds, () => this.clients);
    this.kept = new KeptSeats(this.state, this.authorityMode === 'per-seat');
    liveRooms.set(this.roomId, this);
    this.armIdleTimer();
    this.registerHandlers();
  }

  onJoin(client: Client, _options: unknown, auth?: RoomGrant): void {
    const grant = auth ?? clientGrant(client);
    if (this.isRevoked(grant)) rejection({ code: 'GRANT_REVOKED' }, 403);
    client.auth = grant;
    this.cancelIdleTimer();
    if (this.isV2) return this.joinSeat(client, grant);

    let member = this.state.members.get(grant.sub);
    if (member === undefined) {
      member = new MembershipState();
      member.userId = grant.sub;
      member.name = grant.name;
      member.role = grant.role;
      member.playerIndex = grant.role === 'owner' ? 0 : freePlayerIndex(this.state);
      this.state.members.set(grant.sub, member);
    }
    if (!member.sessions.includes(client.sessionId)) member.sessions.push(client.sessionId);
    member.connected = true;
    this.lastSeenRev.set(grant.sub, this.lastSeenRev.get(grant.sub) ?? this.state.lastRev);

    if (grant.role === 'owner') this.state.editorSessionId = client.sessionId;
    this.clock.setTimeout(() => {
      client.send('welcome', {
        you: { userId: grant.sub, playerIndex: member.playerIndex, sessionId: client.sessionId },
        state: roomStateJson(this.state),
      });
    }, 0);
  }

  onDrop(client: Client): void {
    /* D-N3-3: a v2 seat is never reserved. Making a drop definitive here is what keeps a rejoin an
     * ordinary authenticated join, so one seat can never hold two live sessions. */
    if (this.isV2) {
      this.handleEditorDeparture(client);
      return;
    }
    if (this.forcedLeaves.has(client.sessionId)) return;
    const grant = clientGrant(client);
    const member = this.state.members.get(grant.sub);
    if (member !== undefined) member.connected = this.hasConnectedSession(grant.sub);

    this.handleEditorDeparture(client);
    if (this.clients.length === 0) this.armIdleTimer();
    this.allowReconnection(
      client,
      grant.role === 'owner' ? this.timings.ownerReconnectSec : this.timings.playerReconnectSec,
    );
  }

  onReconnect(client: Client): void {
    if (this.isV2) return;
    const grant = clientGrant(client);
    if (this.isRevoked(grant)) {
      this.forcedLeaves.set(client.sessionId, 'revoked');
      client.send('ended', { reason: 'revoked' });
      client.leave(4001);
      return;
    }
    const member = this.state.members.get(grant.sub);
    if (member !== undefined) member.connected = true;
    this.cancelIdleTimer();
    if (grant.role === 'owner') {
      this.state.editorSessionId = client.sessionId;
      if (this.state.phase === 'pausedForHost') this.setPhase(this.previousPhase);
    }
    client.send('resync', { fromRev: (this.lastSeenRev.get(grant.sub) ?? 0) + 1 });
  }

  async onLeave(client: Client, code?: number): Promise<void> {
    this.matchPauseAcks.delete(client.sessionId);
    this.matchPausePositions.delete(client.sessionId);
    const grant = clientGrant(client);
    const forced = this.forcedLeaves.get(client.sessionId);
    this.forcedLeaves.delete(client.sessionId);
    this.violations.delete(client.sessionId);
    this.rates.prune(Date.now() - 60_000);
    this.handleEditorDeparture(client);
    if (this.isV2) return this.leaveSeat(grant, client, code, forced);
    this.removeSession(grant.sub, client.sessionId);
    if (this.clients.length === 0) this.armIdleTimer();
    if (this.ending) return;

    const hasRemainingOwnerSession = (this.state.members.get(grant.sub)?.sessions.length ?? 0) > 0;
    if (grant.role === 'owner' && !hasRemainingOwnerSession) {
      if (forced === 'revoked') await this.end('revoked');
      else if (code === CloseCode.CONSENTED) await this.end('owner-closed');
      else if (forced === undefined) await this.end('host-left');
    }
  }

  onDispose(): void {
    this.cancelIdleTimer();
    this.clearTickTimer();
    this.matchResumeTimer?.clear();
    this.matchProbeTimer?.clear();
    for (const timer of this.rejoinTimers.values()) timer.clear();
    this.rejoinTimers.clear();
    liveRooms.delete(this.roomId);
  }

  revoke(input: { jti?: string; userId?: string }): void {
    if (input.jti) this.revokedJtis.add(input.jti);
    if (input.userId) this.revokedUsers.add(input.userId);
    for (const client of [...this.clients]) {
      const grant = clientGrant(client);
      if ((input.jti && grant.jti === input.jti) || (input.userId && grant.sub === input.userId)) {
        this.forcedLeaves.set(client.sessionId, 'revoked');
        client.send('ended', { reason: 'revoked' });
        client.leave(4001);
      }
    }
  }

  invalidateUser(userId: string): void {
    this.invalidatedUsers.set(userId, Math.floor(Date.now() / 1000));
    for (const client of [...this.clients]) {
      if (clientGrant(client).sub === userId) {
        this.forcedLeaves.set(client.sessionId, 'revoked');
        client.send('ended', { reason: 'revoked' });
        client.leave(4001);
      }
    }
  }

  /* No forced leave: the seat is the account's, so it gets the ordinary rejoin window instead of a forfeit. */
  evictDevices(deviceId?: string): void {
    for (const client of this.clients.filter((each) => heldByDevice(clientGrant(each), deviceId))) {
      client.send('ended', { reason: 'revoked' });
      client.leave(4001);
    }
  }

  private registerHandlers(): void {
    this.onMessage('*', (client, type, payload) => {
      if (typeof type !== 'string') return this.drop(client, String(type));
      const parsed = RoomClientMessageSchema.safeParse({ t: type, ...normalizePayload(type, payload) });
      if (!parsed.success) return this.drop(client, type);
      if (!this.allowRate(client, parsed.data.t)) return;
      this.handleMessage(client, parsed.data);
    });
  }

  private handleMessage(client: Client, message: RoomClientMessage): void {
    if (message.t.startsWith('match.')) {
      if (message.t === 'match.pause.request' && message.away === false) this.isBack(client);
      else if (message.t === 'match.pause.request') this.pauseMatch(client, message.away === true);
      if (message.t === 'match.resume.request') this.requestMatchResume(client);
      if (message.t === 'match.away.vote') this.awayVote.tick(client, message.epoch, message.yes);
      return this.updateAwayVote();
    }
    if (message.t.startsWith('net.')) return this.handleNetMessage(client, message as NetClientMessage);
    switch (message.t) {
      case 'input': {
        const result = validateInputFrame(message.f);
        const editor = this.editorClient();
        const member = this.state.members.get(clientGrant(client).sub);
        if (!result.ok || editor === undefined || member === undefined) return this.drop(client, message.t);
        editor.send('input', { f: { ...result.frame, playerIndex: member.playerIndex, from: member.userId } });
        return;
      }
      case 'snapshot':
      case 'event':
        if (!this.requireEditor(client, message.t)) return;
        this.broadcast(message.t, withoutType(message), { except: client });
        return;
      case 'design.tx': {
        if (!this.requireEditor(client, message.t)) return;
        const result = validateDesignTx(message.tx, this.state.pin);
        if (!result.ok) return this.drop(client, message.t);
        this.state.lastRev = Math.max(this.state.lastRev, result.tx.rev);
        sendDesign(this.clients, client, message.t, result.tx);
        for (const peer of this.clients) this.lastSeenRev.set(clientGrant(peer).sub, result.tx.rev);
        return;
      }
      case 'presence': {
        if (!this.requireEditor(client, message.t)) return;
        const current = this.state.presence.toJSON();
        const merged = ContractPresenceSchema.safeParse({ ...current, ...message.p });
        if (!merged.success) return this.drop(client, message.t);
        setPresence(this.state.presence, zeroPrivatePresence(merged.data));
        return;
      }
      case 'phase':
        if (!this.requireEditor(client, message.t)) return;
        this.setPhase(message.to);
        if (message.to === 'playing') this.state.playRev = this.state.lastRev;
        return;
      case 'draft.load':
        if (!this.requireEditor(client, message.t)) return;
        if (!isGamesUrl(message.url, this.runtime.gamesOrigin)) return this.drop(client, message.t);
        this.state.draft = Object.assign(new DraftState(), {
          buildId: message.buildId,
          url: message.url,
          expiresAt: Date.now() + 5 * 60_000,
        });
        this.readyUsers.clear();
        this.setPhase('migrating');
        return;
      case 'draft.ready': {
        const draft = this.state.draft;
        if (draft === undefined || draft.buildId !== message.buildId) return this.drop(client, message.t);
        this.readyUsers.add(clientGrant(client).sub);
        const connectedUsers = new Set(this.clients.map((peer) => clientGrant(peer).sub));
        if ([...connectedUsers].every((userId) => this.readyUsers.has(userId))) {
          this.state.pin.buildId = draft.buildId;
          this.state.draft = undefined;
          this.readyUsers.clear();
          this.setPhase('editing');
        }
        return;
      }
      case 'kick':
        if (!this.requireEditor(client, message.t)) return;
        for (const peer of [...this.clients]) {
          if (clientGrant(peer).sub === message.userId) {
            this.forcedLeaves.set(peer.sessionId, 'kick');
            peer.leave(4003);
          }
        }
        return;
      case 'ping':
        client.send('pong', { c: message.c, s: Date.now() });
        return;
    }
  }

  /* ---------------------------------------------------------------- protocol 2 */

  private get isV2(): boolean {
    return this.state.protocol === PROTOCOL_VERSION;
  }

  private seatFor(client: Client): SeatState | undefined {
    return seatOfUser(this.state, clientGrant(client).sub);
  }

  private handleNetMessage(client: Client, message: NetClientMessage): void {
    // A page he left behind does not speak for the one he plays on.
    if (!isLeftBehind(client, this.clients)) this.hear(client);
    switch (message.t) {
      case 'net.ready': {
        const seat = this.seatFor(client);
        if (seat === undefined) return this.drop(client, message.t, 'SPECTATOR_NOT_SEATED');
        seat.ready = message.ready;
        if (message.ready) client.userData = { ...client.userData, away: false };
        if (message.ready && this.inLobby) this.matchAwayHolds.delete(seat.userId);
        this.broadcastSeats();
        return;
      }
      case 'net.start.request':
        return this.startEpoch(client, message.force === true);
      case 'net.end.request':
        return this.finishEpoch(client, message.epoch);
      case 'net.seat.request':
        return this.moveSeat(client, message.seat);
      case 'net.pause.ack':
        return this.acknowledgeMatchPause(client, message.epoch, message.tick);
      case 'net.pause.position':
        return this.recordMatchPosition(client, message.epoch, message.tick);
      case 'net.pause.late':
        if (
          this.state.matchPausedBy &&
          message.epoch === this.state.epoch &&
          message.tick === this.matchPauseTick &&
          this.seatFor(client) &&
          !isLeftBehind(client, this.clients)
        )
          this.sendAwayLate(clientGrant(client).sub);
        return;
      default:
        return this.relay(client, message);
    }
  }

  /** A v2 join: the room assigns the seat, binds a spectator when the seats are gone, then welcomes. */
  private joinSeat(client: Client, grant: RoomGrant): void {
    let seat = seatOfUser(this.state, grant.sub);
    if (seat === undefined) {
      const free = this.kept.seatFor(grant.sub);
      if (free === undefined) {
        if (!this.state.spectators.includes(grant.sub)) this.state.spectators.push(grant.sub);
      } else {
        bindUser(free, grant.sub, grant.name);
        seat = free;
      }
    } else {
      markOnline(seat);
      if (!this.silence.isAway(grant.sub)) this.cancelRejoinTimer(seat.seat);
      if (this.matchLostUsers.delete(grant.sub)) this.endAbsence(grant.sub);
    }

    const back = this.kept.returned(grant.sub);
    if (seat !== undefined) {
      this.silence.joined(grant.sub);
      if (this.inLobby) this.matchAwayHolds.delete(grant.sub);
      attachSession(this.state, grant.sub, client.sessionId);
      syncMembersFromSeats(this.state);
      this.lastSeenRev.set(grant.sub, this.lastSeenRev.get(grant.sub) ?? this.state.lastRev);
      this.replacePrimary();
    }
    if (grant.role === 'owner' && !grant.deviceId) this.state.editorSessionId = client.sessionId;
    if (seat !== undefined) this.broadcastSeatEvent('net.seat.online', seat.seat);
    if (!back) this.broadcastSeats();

    const you = youIn(seat, grant.sub, client.sessionId);
    this.clock.setTimeout(() => {
      client.send('welcome', {
        you,
        ...(this.state.epoch === '' ? {} : { epoch: this.state.epoch }),
        state: roomStateJson<RoomStateV2>(this.state),
      });
      if (back) {
        const seats = onlySeatOf(this.state, grant.sub);
        client.send('net.seats', { epoch: this.state.epoch, seats, spectators: [] });
        this.broadcastSeats();
      }
      this.awayVote.tellAgain();
      this.updateAwayVote();
      if (this.state.epoch === '') return;
      const preparedPause = this.matchUsesBarrier && this.state.pausedAt !== 0;
      client.send('net.start', startPayload(this.state, this.authorityMode, seat?.seat, preparedPause));
      if (preparedPause && seat !== undefined && this.state.matchResumeAt === 0) this.armMatchAckTimeout();
      if (this.matchUsesBarrier && this.state.pausedAt === 0 && seat !== undefined) this.probeMatchPositions();
      const news = matchNews(this.state, this.matchUsesBarrier ? this.matchPauseTick : undefined, seat !== undefined);
      for (const [type, payload] of news) client.send(type, payload);
    }, 0);

    if (seat !== undefined) {
      this.requestResumeIfPauserForfeited();
      this.resumeMatchWhenPrepared();
    }
    this.resumeIfReady();
  }

  /** A v2 departure: the seat survives its occupant; only the window or a deliberate exit ends it. */
  private leaveSeat(grant: RoomGrant, client: Client, code: number | undefined, forced: ForcedLeave | undefined): void {
    const lastSession = this.removeSession(grant.sub, client.sessionId, true);
    if (this.clients.length === 0) this.armIdleTimer();
    const seat = seatOfUser(this.state, grant.sub);
    if (seat === undefined) return this.dropSpectator(grant.sub);
    if (this.ending) return;
    if (!lastSession) {
      const left = awayFromAll(grant.sub, this.clients);
      if (left && !this.matchAwayHolds.has(grant.sub)) this.pauseMatch(left, true);
      // A page joins anew before its old connection counts as dead, and a pause may have waited for that one alone.
      return this.stopOrResumeWhenReady();
    }
    markOffline(seat);
    syncMembersFromSeats(this.state);
    /* D-N3-14: a deliberate exit forfeits at once — it never announces an offline window it will not hold. */
    if (forced !== undefined) this.loseSeat(seat, 'sent-out');
    else if (code === CloseCode.CONSENTED) this.loseSeat(seat, 'left');
    else if (this.matchLateUsers.has(grant.sub) && !seat.forfeited) this.loseSeat(seat, 'late');
    else if (!seat.forfeited) {
      this.broadcastSeatEvent('net.seat.offline', seat.seat);
      this.openRejoinWindow(seat);
    }
    this.broadcastSeats();
    this.updateAwayVote();
    if (nobodyPlays(this.state) && !(this.state.epoch === '' && this.kept.expectsSomebody)) void this.end('abandoned');
  }

  private dropSpectator(userId: string): void {
    const index = this.state.spectators.indexOf(userId);
    if (index < 0 || this.hasConnectedSession(userId)) return;
    this.state.spectators.splice(index, 1);
    this.broadcastSeats();
  }

  /** Its expiry gives the seat up, and a match that loses its primary this way elects another. */
  private openRejoinWindow(seat: SeatState): void {
    this.cancelMatchResume();
    if (!this.silence.isAway(seat.userId) || !this.rejoinTimers.has(seat.seat)) {
      this.cancelRejoinTimer(seat.seat);
      this.armRejoinTimer(seat, rejoinWaitMs(this.timings, this.state));
    }

    if (this.state.epoch === '') return;
    if (Date.now() < this.state.startAt) return this.cancelStart('seat-offline');
    if (this.pauseOnDisconnect && !seat.forfeited) this.pauseForLost(seat);
  }

  /** No tick runs without his input, so the match stops in a pause that says whom it waits for (#3881). */
  private pauseForLost(seat: SeatState): void {
    if (!this.matchAwayHolds.has(seat.userId)) {
      this.matchAwayHolds.set(seat.userId, Date.now());
      this.matchLostUsers.add(seat.userId);
    }
    this.matchResumeRequested = false;
    this.pauseSeat(seat, true, () => !seat.forfeited);
  }

  private armRejoinTimer(seat: SeatState, waitMs: number): void {
    const expired = () => {
      // The others decide about him, and no clock does.
      if (this.awayVote.decides) return this.armRejoinTimer(seat, waitMs);
      this.rejoinTimers.delete(seat.seat);
      const played = this.state.epoch === '' || !this.silence.isAway(seat.userId);
      const back = this.hasConnectedSession(seat.userId) && played;
      if (!seat.forfeited && !back) this.loseSeat(seat, 'late');
    };
    this.rejoinTimers.set(seat.seat, this.clock.setTimeout(expired, waitMs));
  }

  /** Goes on without the missing players once everybody who is there wants to, and tells the pages what has changed. */
  private updateAwayVote(): void {
    const { goOnWithout, news } = this.awayVote.update();
    if (news) this.broadcast('match.away', news);
    if (goOnWithout.length === 0) return;
    for (const seat of goOnWithout) {
      this.loseSeat(seat, 'late');
      this.sendAwayLate(seat.userId);
    }
    this.matchMenuPause = undefined;
    this.matchResumeRequested = true;
    this.stopOrResumeWhenReady();
    this.updateAwayVote();
  }

  private cancelMatchResume(): void {
    if (this.state.matchResumeAt !== 0) {
      this.matchResumeTimer?.clear();
      this.matchResumeTimer = undefined;
      this.state.matchResumeAt = 0;
      this.matchResumeRequested = false;
      if (this.matchUsesBarrier) {
        const { epoch, startAt } = this.state;
        this.sendToStopped('net.pause', { epoch, tick: this.matchPauseTick, startAt });
        this.armMatchAckTimeout();
      }
      this.broadcast('match.pause', { by: this.state.matchPausedBy, name: this.state.matchPauseName });
    }
  }

  /** A per-seat game is played in matches. Without one everybody is in its lobby, which no pause covers (#3980). */
  private get inLobby(): boolean {
    return this.authorityMode === 'per-seat' && this.initialPhase === 'playing' && this.state.epoch === '';
  }

  /** The pages that have to answer for their seats before a match stops or goes on. */
  private matchPages(): Client[] {
    return this.clients.filter((peer) => this.seatFor(peer)?.forfeited === false && !isLeftBehind(peer, this.clients));
  }

  /** The pages that still owe an answer before a paused match has stopped. */
  private awaitedPages(): Client[] {
    if (!this.matchUsesBarrier || this.state.matchPausedBy === '' || this.state.matchResumeAt !== 0) return [];
    const unasked = (peer: Client) => !this.matchPausePositions.has(peer.sessionId);
    return this.state.pausedAt === 0 ? this.matchPages().filter(unasked) : this.unstoppedPages();
  }

  /** Those of them that have not stopped at the common tick yet. */
  private unstoppedPages(): Client[] {
    return this.matchPages().filter((peer) => !this.matchPauseAcks.has(peer.sessionId));
  }

  /** In the lobby `away` only makes the next match start paused, unless he is back by then: Resume, Ready, a new page. */
  private pauseMatch(client: Client, away = false): void {
    const seat = this.isV2 && this.pauseOnDisconnect ? this.seatFor(client) : undefined;
    if (seat === undefined || seat.forfeited) return;
    if (away) client.userData = { ...client.userData, away };
    if (isLeftBehind(client, this.clients)) return this.stopOrResumeWhenReady();
    if (away) {
      // Not again: a page that nobody looks at also says so each time it has lost its connection.
      if (!this.matchAwayHolds.has(seat.userId)) this.matchAwayHolds.set(seat.userId, Date.now());
      this.matchLostUsers.delete(seat.userId);
      // A page that hides asks for an ordinary pause first, which was not the menu's then.
      const menu = this.matchMenuPause;
      if (menu?.userId === seat.userId && Date.now() - menu.at < 1_000) this.matchMenuPause = undefined;
      this.matchResumeRequested = false;
      this.cancelMatchResume();
    }
    const inUse = () => this.matchPages().includes(client);
    const pause = () => this.state.phase === 'playing' && inUse() && this.pauseSeat(seat, away, inUse);
    // A hidden page asks for an ordinary pause first and says that it is away right after.
    if (away || sessionsOf(this.clients, seat.userId).length === 1) pause();
    else this.clock.setTimeout(pause, 250);
  }

  private pauseSeat(seat: SeatState, away: boolean, available: () => boolean): void {
    if (this.inLobby || this.state.matchResumeAt !== 0) return;
    if (this.state.matchPausedBy !== '') {
      if (away || this.matchMenuPause) return;
      // It holds the match on once nobody is missing any more.
      this.matchMenuPause = { userId: seat.userId, at: Date.now() };
      this.matchResumeRequested = false;
      return this.menuTakesOver();
    }
    if (this.state.pausedAt !== 0) return away ? this.pausedBy(seat) : undefined;
    if (this.state.epoch !== '' && Date.now() < this.state.startAt) {
      const epoch = this.state.epoch;
      const due = () => this.state.phase === 'playing' && this.state.epoch === epoch && available();
      this.clock.setTimeout(() => {
        if (due() && (!away || this.matchAwayHolds.has(seat.userId))) this.pauseSeat(seat, away, available);
      }, this.state.startAt - Date.now());
      return;
    }
    this.state.matchPausedBy = seat.userId;
    this.state.matchPauseName = seat.name;
    if (!away) this.matchMenuPause = { userId: seat.userId, at: Date.now() };
    this.matchPauseAcks.clear();
    this.matchPausePositions.clear();
    this.matchResumeRequested = false;
    // A lost connection cannot say where its game stands, so then the clock stops at once.
    this.matchUsesBarrier = this.state.epoch !== '' && this.authorityMode === 'per-seat' && !this.anySeatOffline();
    if (this.state.epoch !== '' && this.state.pausedAt === 0) {
      if (this.matchUsesBarrier) this.probeMatchPositions();
      else this.pauseClockNow();
    }
    this.broadcast('match.pause', { by: seat.userId, name: seat.name });
  }

  private pausedBy({ userId, name }: SeatState): void {
    Object.assign(this.state, { matchPausedBy: userId, matchPauseName: name });
    this.broadcast('match.pause', { by: userId, name });
  }

  /** Nobody is missing any more, so the pause is his who opened the menu meanwhile. */
  private menuTakesOver(): void {
    const seat = this.matchMenuPause && seatOfUser(this.state, this.matchMenuPause.userId);
    if (seat && this.matchAwayHolds.size === 0 && this.state.matchPausedBy !== seat.userId) this.pausedBy(seat);
  }

  /** Asks every seat for its tick again, so the boundary lead covers only the time since this probe. */
  private probeMatchPositions(again = false): void {
    this.matchPausePositions.clear();
    this.matchProbeAt = Date.now();
    this.matchProbedAgain = again;
    this.broadcast('net.pause.probe', { epoch: this.state.epoch });
    this.matchProbeTimer?.clear();
    this.matchProbeTimer = this.clock.setTimeout(() => this.fallBackFromSilentProbe(), MATCH_PROBE_TIMEOUT_MS);
  }

  /**
   * A silent seat that never announced the barrier runs an SDK built before it (Blobs): pause at the room's tick, now.
   * One that announced it is only slow (a starved CPU, #3352) and gets as long to answer as to acknowledge. After that its
   * game is gone although the page is there (#3736), and a pause that waits for it would hold the others for good.
   */
  private fallBackFromSilentProbe(): void {
    if (!this.matchUsesBarrier || !this.state.matchPausedBy || this.state.pausedAt !== 0) return;
    const silent = this.matchPages().filter((peer) => !this.matchPausePositions.has(peer.sessionId));
    if (silent.length === 0) return;
    const left = this.matchProbeAt + shortWaitMs(this.timings) - Date.now();
    if (silent.every((peer) => peer.userData?.barrier === true)) {
      if (left <= 0) this.sendAwayOverdue(silent);
      const next = left > 0 ? left : shortWaitMs(this.timings);
      return void (this.matchProbeTimer = this.clock.setTimeout(() => this.fallBackFromSilentProbe(), next));
    }
    this.matchUsesBarrier = false;
    this.matchPausePositions.clear();
    this.pauseClockNow();
    this.resumeMatchWhenPrepared();
  }

  private pauseClockNow(): void {
    const now = (this.state.pausedAt = Date.now());
    const { epoch, startAt } = this.state;
    this.broadcast('net.pause', { epoch, tick: tickAt(this.state, now), startAt });
  }

  /** A seat that has not reached the prepared boundary in time is late: it leaves the match, which goes on without it. */
  private armMatchAckTimeout(): void {
    this.matchProbeTimer?.clear();
    this.matchProbeTimer = this.clock.setTimeout(() => {
      this.matchProbeTimer = undefined;
      if (!this.matchUsesBarrier || !this.state.matchPausedBy || this.state.pausedAt === 0) return;
      this.sendAwayOverdue(this.unstoppedPages());
      this.armMatchAckTimeout();
    }, shortWaitMs(this.timings));
  }

  /** While a seat is offline the others may be waiting for its input, and its own window decides first. */
  private sendAwayOverdue(pages: Client[]): void {
    for (const page of this.anySeatOffline() ? [] : pages) {
      const { sub } = clientGrant(page);
      const since = this.matchAwayHolds.get(sub);
      if (since !== undefined && this.awayVote.decides) continue;
      if (awayTooLong(this.timings, this.state.startAt, since)) this.sendAwayLate(sub);
    }
  }

  /** All his pages go, or one that he does not look at would keep the seat connected and the others waiting. */
  private sendAwayLate(userId: string): void {
    this.matchLateUsers.add(userId);
    for (const peer of this.clients) if (clientGrant(peer).sub === userId) peer.leave(4004);
  }

  private recordMatchPosition(client: Client, epoch: string, tick: number): void {
    if (epoch === this.state.epoch) client.userData = { ...client.userData, barrier: true };
    if (!this.matchUsesBarrier || !this.state.matchPausedBy || this.state.pausedAt !== 0 || epoch !== this.state.epoch)
      return;
    if (this.seatFor(client)?.forfeited !== false) return;
    const maxRoomTick = tickAt(this.state, Date.now()) + SIM_TICK_HZ;
    this.matchPausePositions.set(client.sessionId, Math.min(tick, maxRoomTick));
    this.prepareMatchWhenPositionsReady(true);
  }

  private prepareMatchWhenPositionsReady(answered = false): void {
    if (!this.matchUsesBarrier || !this.state.matchPausedBy || this.state.pausedAt !== 0) return;
    const players = this.matchPages();
    if (players.length === 0 || this.anySeatOffline()) return;
    if (players.some((peer) => !this.matchPausePositions.has(peer.sessionId))) return;
    // The games stand still since they answered, and a stop counted from old answers lies far ahead of them. So the room
    // asks again, but only once for a late answer: a page can always be this slow (#3352).
    if (Date.now() - this.matchProbeAt > 1_000 && !(answered && this.matchProbedAgain))
      return this.probeMatchPositions(answered);
    const leadTicks = Math.max(12, Math.ceil(((Date.now() - this.matchProbeAt) * SIM_TICK_HZ) / 1000) + 6);
    this.matchPauseTick = Math.max(...players.map((peer) => this.matchPausePositions.get(peer.sessionId)!)) + leadTicks;
    this.state.pausedAt = this.state.startAt + Math.ceil((this.matchPauseTick * 1000) / SIM_TICK_HZ);
    this.armMatchAckTimeout();
    this.broadcast('net.pause.prepare', { epoch: this.state.epoch, tick: this.matchPauseTick });
  }

  /** The match waits no longer for him. Once it waits for nobody, it goes on, unless somebody paused it from the menu. */
  private endAbsence(userId: string): void {
    const waited = this.matchAwayHolds.delete(userId);
    if (waited && this.state.pausedAt !== 0) this.armMatchAckTimeout();
    // The time to answer starts anew, or the old one could run out on him when he is hardly back.
    else if (waited && this.silence.isLate(userId) && this.matchUsesBarrier) this.probeMatchPositions();
    if (this.state.matchPausedBy === '' || this.matchAwayHolds.size > 0) return;
    if (this.matchMenuPause) return this.menuTakesOver();
    this.matchResumeRequested = true;
  }

  /** The match goes on with somebody it had stopped for. Who has left the page meanwhile is still away. */
  private hear(client: Client): void {
    const { sub } = clientGrant(client);
    const back = this.silence.heard(sub, Date.now()) ? this.seatFor(client) : undefined;
    if (back?.connected) this.cancelRejoinTimer(back.seat);
    if (!this.silence.isLate(sub)) return;
    const lost = this.matchLostUsers.delete(sub);
    if (lost) this.endAbsence(sub);
    this.silence.backInTime(sub);
    if (lost) this.stopOrResumeWhenReady();
  }

  /** This is the page he looks at. One of his that made the match stop is frozen, and nobody waits for it any more. */
  private playsOn(client: Client): void {
    client.userData = { ...client.userData, away: false };
    const { sub } = clientGrant(client);
    const frozen = this.silence.isLate(sub) ? this.awaitedPages() : [];
    for (const page of frozen)
      if (page !== client && clientGrant(page).sub === sub) page.userData = { ...page.userData, away: true };
  }

  /** He looks at the page again. */
  private isBack(client: Client): void {
    const seat = this.seatFor(client);
    if (seat === undefined || seat.forfeited) return;
    this.playsOn(client);
    this.endAbsence(seat.userId);
    this.stopOrResumeWhenReady();
  }

  private requestMatchResume(client: Client): void {
    const seat = this.seatFor(client);
    if (!this.isV2 || seat === undefined || seat.forfeited) return;
    this.playsOn(client);
    if (this.state.matchPausedBy === '') return void this.matchAwayHolds.delete(seat.userId);
    if (this.state.matchResumeAt !== 0) return;
    const occupied = [...this.state.seats].filter((row) => row.userId !== '' && !row.forfeited);
    // Where the others vote, a Resume gives nobody up.
    const late = this.awayVote.decides ? [] : awayToGiveUp(this.timings, this.state, this.matchAwayHolds, seat.userId);
    const pauserSeated = occupied.some((row) => row.userId === this.state.matchPausedBy && !late.includes(row.userId));
    const allowed = seat.userId === this.state.matchPausedBy || occupied.length === 2 || !pauserSeated;
    // He looks at the page again, and his game still has to run up to the common stop.
    if (allowed || this.matchMenuPause?.userId === seat.userId) this.matchMenuPause = undefined;
    this.endAbsence(seat.userId);
    if (allowed) this.matchResumeRequested = true;
    if (allowed) late.forEach((userId) => this.sendAwayLate(userId));
    if (this.matchAwayHolds.size > 0 || !this.matchResumeRequested || occupied.some((row) => !row.connected)) return;
    this.stopOrResumeWhenReady();
  }

  private acknowledgeMatchPause(client: Client, epoch: string, tick: number): void {
    if (!this.state.matchPausedBy || epoch !== this.state.epoch || tick !== this.matchPauseTick) return;
    if (this.seatFor(client)?.forfeited !== false) return;
    this.matchPauseAcks.add(client.sessionId);
    this.resumeMatchWhenPrepared();
  }

  private stopOrResumeWhenReady(): void {
    this.prepareMatchWhenPositionsReady();
    this.resumeMatchWhenPrepared();
  }

  private resumeMatchWhenPrepared(): void {
    if (
      !this.matchResumeRequested ||
      this.matchEpochPausePending ||
      this.state.matchResumeAt !== 0 ||
      !this.state.matchPausedBy ||
      this.matchAwayHolds.size > 0
    )
      return;
    if (this.matchUsesBarrier && this.state.pausedAt === 0) return;
    if (this.anySeatOffline()) return;
    if (this.matchUsesBarrier && this.unstoppedPages().length > 0) return;
    this.scheduleMatchResume();
  }

  /**
   * To all but a player's page that still has to run up to the common tick: one he left behind, or opened during the
   * countdown. It would forget its stop, run past it while the countdown can still break off, and count as late.
   */
  private sendToStopped(type: 'net.pause' | 'net.resume', payload: object): Client[] {
    const running = (peer: Client) =>
      this.seatFor(peer)?.forfeited === false && !this.matchPauseAcks.has(peer.sessionId);
    const stopped = this.clients.filter((peer) => !running(peer));
    for (const peer of stopped) peer.send(type, payload);
    return stopped;
  }

  private scheduleMatchResume(): void {
    this.matchProbeTimer?.clear();
    this.matchProbeTimer = undefined;
    const at = Date.now() + 3_000;
    this.state.matchResumeAt = at;
    this.broadcast('match.resume', { at });
    const barrierClock = this.matchUsesBarrier ? resumeAt(this.state, at) : undefined;
    const goOn = { epoch: this.state.epoch, tick: this.matchPauseTick, startAt: barrierClock?.startAt };
    const told = barrierClock ? this.sendToStopped('net.resume', { ...goOn, at }) : [];
    this.matchResumeTimer = this.clock.setTimeout(() => {
      this.matchResumeTimer = undefined;
      Object.assign(this.state, { matchPausedBy: '', matchPauseName: '', matchResumeAt: 0 });
      this.matchResumeRequested = false;
      this.matchPauseAcks.clear();
      this.matchAwayHolds.clear();
      this.matchLostUsers.clear();
      this.matchMenuPause = undefined;
      this.matchLateUsers.clear();
      this.matchUsesBarrier = false;
      if (barrierClock) {
        Object.assign(this.state, barrierClock);
        for (const peer of this.clients) if (this.seatFor(peer) && !told.includes(peer)) peer.send('net.resume', goOn);
      } else this.resumeIfReady();
      this.broadcast('match.resumed', {});
    }, 3_000);
  }

  private resumeIfReady(): void {
    if (this.state.matchPausedBy !== '') return;
    if (this.state.epoch === '' || this.state.pausedAt === 0) return;
    if (this.anySeatOffline()) return;
    const now = Date.now();
    const clock = resumeAt({ startAt: this.state.startAt, pausedAt: this.state.pausedAt }, now);
    Object.assign(this.state, clock);
    this.broadcast('net.resume', { epoch: this.state.epoch, tick: tickAt(clock, now), startAt: clock.startAt });
  }

  /** A match forfeits the seat. Without one it is emptied, and kept for the same account (#3857) unless it was sent out. */
  private loseSeat(seat: SeatState, why: 'late' | 'left' | 'sent-out'): void {
    this.matchLostUsers.delete(seat.userId);
    if (this.matchMenuPause?.userId === seat.userId) this.matchMenuPause = undefined;
    this.endAbsence(seat.userId);
    this.cancelRejoinTimer(seat.seat);
    /* The others may have waited for this seat's input, so their time to stop counts from now. */
    if (this.matchUsesBarrier && this.state.matchPausedBy && this.state.pausedAt !== 0) this.armMatchAckTimeout();
    if (why !== 'sent-out') this.kept.remember(seat, why === 'left');
    if (this.state.epoch === '' && why !== 'sent-out') {
      freeSeat(seat, teamOf(seat.seat, this.teamsPolicy));
      syncMembersFromSeats(this.state);
    } else {
      forfeit(seat);
      this.broadcastSeatEvent('net.seat.forfeit', seat.seat);
    }
    this.replacePrimary();
    // Nobody is left to end this match, and it would keep out everybody who comes back.
    if (why === 'late' && this.state.epoch !== '' && nobodyPlays(this.state)) return this.endEpoch();
    this.broadcastSeats();
    this.requestResumeIfPauserForfeited();
    this.stopOrResumeWhenReady();
    this.resumeIfReady();
  }

  /** Only the primary seat can end a match. Given up while nobody else is connected, it goes to the first who comes back. */
  private replacePrimary(): void {
    if (this.state.epoch === '' || !this.state.seats[this.state.primarySeat]?.forfeited) return;
    const next = electPrimary(this.state);
    if (next === undefined) return;
    this.state.primarySeat = next;
    this.broadcast('net.primary', { epoch: this.state.epoch, seat: next });
  }

  private startEpoch(client: Client, force: boolean): void {
    const seat = this.seatFor(client);
    if (seat === undefined) return this.drop(client, 'net.start.request', 'SPECTATOR_NOT_SEATED');
    /* The primary is derived, not stored history: elect before validating so a room whose seat 0 never
     * joined (or forfeited) can still start, and a stale primary cannot hold the match. */
    const elected = electPrimary(this.state);
    if (elected !== undefined) this.state.primarySeat = elected;
    if (seat.seat !== this.state.primarySeat) return this.drop(client, 'net.start.request', 'NOT_PRIMARY');
    if (this.state.epoch !== '') return this.drop(client, 'net.start.request', 'EPOCH_ACTIVE');
    if (!canStart(seatsSnapshot(this.state), this.minPlayers, force))
      return this.drop(client, 'net.start.request', 'NOT_READY');

    const preEpochPauser = this.matchAwayHolds.size > 0 ? this.state.matchPausedBy : '';
    const minted = mintEpoch({ now: Date.now(), primarySeat: this.state.primarySeat, leadMs: this.startLeadMs });
    Object.assign(this.state, minted);
    this.matchEpochPausePending = preEpochPauser !== '';
    this.setPhase('playing');
    this.state.playRev = this.state.lastRev;
    this.broadcast('net.primary', { epoch: minted.epoch, seat: minted.primarySeat });
    for (const peer of this.clients)
      peer.send('net.start', startPayload(this.state, this.authorityMode, this.seatFor(peer)?.seat));
    this.startTickTimer();
    if (preEpochPauser) {
      this.clock.setTimeout(
        () => {
          if (this.state.epoch !== minted.epoch || this.state.phase !== 'playing') return;
          this.matchEpochPausePending = false;
          if (this.state.matchPausedBy !== preEpochPauser) return;
          const pauser = pauserOf(this.state, preEpochPauser, this.matchAwayHolds);
          if (!pauser) return;
          const resumeRequested = this.matchResumeRequested;
          this.state.matchPausedBy = '';
          this.state.matchPauseName = '';
          this.pauseSeat(pauser, this.matchAwayHolds.has(pauser.userId), () => !pauser.forfeited);
          this.matchResumeRequested = resumeRequested;
          this.stopOrResumeWhenReady();
        },
        Math.max(0, minted.startAt - Date.now()),
      );
    }
  }

  /** Once the pauser has forfeited, nobody may be left holding the pause: the countdown starts when every seat is back. */
  private requestResumeIfPauserForfeited(): void {
    if (this.state.matchPausedBy === '' || this.state.matchResumeAt !== 0) return;
    if (this.matchAwayHolds.size > 0) return;
    const seats = [...this.state.seats];
    if (seats.some((row) => row.userId === this.state.matchPausedBy && !row.forfeited)) return;
    if (seats.some((row) => row.userId !== '' && !row.connected && !row.forfeited)) return;
    this.matchResumeRequested = true;
  }

  private cancelStart(reason: 'seat-offline' | 'not-ready'): void {
    if (this.state.epoch === '') return;
    this.clearMatchPause();
    this.backToLobby();
    this.broadcast('net.start.cancel', { reason });
  }

  private backToLobby(): void {
    this.state.epoch = '';
    this.state.startAt = 0;
    this.state.pausedAt = 0;
    this.state.seed = 0;
    this.clearTickTimer();
    for (const userId of this.silence.restart()) if (this.matchLostUsers.delete(userId)) this.endAbsence(userId);
    this.setPhase(this.initialPhase);
    this.updateAwayVote();
    if (this.clients.length === 0) this.armIdleTimer();
  }

  /**
   * `net.end.request` / `net.epoch.end` (D-N3-11): the smallest way to serve best-of-three. Every seat
   * number is kept and every forfeited seat is released, so a round that lost a player can still seat four.
   */
  private finishEpoch(client: Client, epoch: string): void {
    const seat = this.seatFor(client);
    if (seat === undefined) return this.drop(client, 'net.end.request', 'SPECTATOR_NOT_SEATED');
    if (seat.seat !== this.state.primarySeat) return this.drop(client, 'net.end.request', 'NOT_PRIMARY');
    if (this.state.epoch === '' || this.state.epoch !== epoch) return this.drop(client, 'net.end.request', 'NO_EPOCH');
    this.endEpoch();
  }

  private endEpoch(): void {
    const tick = tickAt(this.state, Date.now());
    this.clearMatchPause();
    this.broadcast('net.epoch.end', { epoch: this.state.epoch, tick });
    // An offline seat keeps its window: the next match would otherwise wait for it without end.
    releaseForfeited(this.state, this.teamsPolicy);
    syncMembersFromSeats(this.state);
    this.backToLobby();
    this.broadcastSeats();
  }

  private moveSeat(client: Client, target: number): void {
    const seat = this.seatFor(client);
    if (seat === undefined) return this.drop(client, 'net.seat.request', 'SPECTATOR_NOT_SEATED');
    if (this.state.epoch !== '') return this.drop(client, 'net.seat.request', 'EPOCH_ACTIVE');
    const destination = [...this.state.seats].find((row) => row.seat === target);
    if (destination === undefined || !isFree(destination) || this.kept.isKept(target)) {
      return this.drop(client, 'net.seat.request', 'INVALID_SEAT_REQUEST');
    }
    const userId = seat.userId;
    const name = seat.name;
    this.cancelRejoinTimer(seat.seat);
    freeSeat(seat, teamOf(seat.seat, this.teamsPolicy));
    bindUser(destination, userId, name);
    syncMembersFromSeats(this.state);
    this.broadcastSeats();
  }

  /** Validates the envelope, re-stamps the sender's seat from the grant and routes. Never parses `data`. */
  private relay(client: Client, message: NetClientMessage): void {
    const epoch = 'epoch' in message ? message.epoch : undefined;
    const lobbyEvent = message.t === 'net.event' && epoch === 'lobby' && this.state.epoch === '';
    if (!lobbyEvent && (this.state.epoch === '' || epoch !== this.state.epoch))
      return this.drop(client, message.t, 'NO_EPOCH');
    const seat = this.seatFor(client);
    if (seat === undefined) return this.drop(client, message.t, 'SPECTATOR_NOT_SEATED');

    const stamped = restamp(message, seat.seat);
    const sender = { sessionId: client.sessionId, seat: seat.seat };
    const result = roomRecipients(this.state, this.clients, stamped, sender);
    if (result.drop !== undefined) return this.drop(client, message.t, result.drop);
    for (const peer of this.clients) {
      if (result.sessions.includes(peer.sessionId)) peer.send(stamped.t, payloadOf(stamped));
    }
  }

  private broadcastSeats(): void {
    this.broadcast('net.seats', {
      epoch: this.state.epoch,
      seats: seatsSnapshot(this.state),
      spectators: [...this.state.spectators],
    });
  }

  private broadcastSeatEvent(event: 'net.seat.online' | 'net.seat.offline' | 'net.seat.forfeit', seat: number): void {
    this.broadcast('net.seat', { event, epoch: this.state.epoch, seat });
  }

  private anySeatOffline(): boolean {
    return [...this.state.seats].some((seat) => seat.userId !== '' && !seat.connected && !seat.forfeited);
  }

  private startTickTimer(): void {
    this.silence.restart();
    this.clearTickTimer();
    this.tickTimer = this.clock.setInterval(() => {
      if (this.state.epoch === '') return;
      this.updateAwayVote();
      const serverTime = Date.now();
      this.broadcast('net.tick', { epoch: this.state.epoch, serverTime, tick: tickAt(this.state, serverTime) });
      // The app holds a page that opens during a pause, and then its game's clock starts only when it hears this again.
      const stopping = this.matchUsesBarrier && this.state.pausedAt !== 0 && this.state.matchResumeAt === 0;
      for (const peer of stopping ? this.unstoppedPages() : [])
        peer.send('net.pause.prepare', { epoch: this.state.epoch, tick: this.matchPauseTick });
      const held = this.state.pausedAt !== 0 || this.state.matchPausedBy !== '' || this.anySeatOffline();
      const running = !held && serverTime >= this.state.startAt;
      if (this.authorityMode !== 'per-seat') return;
      const seated = connectedUsers(this.state);
      const awaited = this.awaitedPages().map((peer) => clientGrant(peer).sub);
      const { gone, late } = this.silence.check(seated, running, awaited, serverTime);
      for (const peer of [...this.clients]) if (gone.includes(clientGrant(peer).sub)) peer.leave(4004);
      // An SDK from before the common stop would take the pause as a jump of its clock, so there the match only waits.
      if (!this.pauseOnDisconnect || !this.matchPages().every((peer) => peer.userData?.barrier)) return;
      for (const userId of late.filter((user) => !this.matchAwayHolds.has(user))) {
        this.silence.markLate(userId);
        this.pauseForLost(seatOfUser(this.state, userId)!);
      }
      if (late.length > 0) this.updateAwayVote();
    }, 1_000);
  }

  private clearTickTimer(): void {
    this.tickTimer?.clear();
    this.tickTimer = undefined;
  }

  private cancelRejoinTimer(seat: number): void {
    this.rejoinTimers.get(seat)?.clear();
    this.rejoinTimers.delete(seat);
  }

  private requireEditor(client: Client, type: string): boolean {
    if (client.sessionId === this.state.editorSessionId) return true;
    this.drop(client, type);
    return false;
  }

  private allowRate(client: Client, type: RoomClientMessage['t']): boolean {
    const limit = RATE_LIMITS[type];
    if (this.rates.allow(`${client.sessionId}:${type}`, limit)) return true;
    this.drop(client, type);
    return false;
  }

  private drop(client: Client, type: string, code?: DropCode): void {
    if (code !== undefined) this.seatDrops[code] = (this.seatDrops[code] ?? 0) + 1;
    const metric = Object.hasOwn(RATE_LIMITS, type) ? type : 'invalid';
    this.droppedCounts[metric] = (this.droppedCounts[metric] ?? 0) + 1;
    recordDropped(metric);
    if (this.violations.add(client.sessionId)) {
      this.forcedLeaves.set(client.sessionId, 'rate');
      client.leave(4002);
    }
  }

  private editorClient(): Client | undefined {
    return this.clients.find((client) => client.sessionId === this.state.editorSessionId);
  }

  private connectedOwnerSessions(): Client[] {
    return this.clients.filter((client) => {
      const grant = clientGrant(client);
      return grant.sub === this.state.ownerId && !grant.deviceId;
    });
  }

  private handleEditorDeparture(client: Client): void {
    if (client.sessionId !== this.state.editorSessionId) return;
    const replacement = this.connectedOwnerSessions().at(-1);
    if (replacement) {
      this.state.editorSessionId = replacement.sessionId;
      return;
    }
    this.previousPhase = this.state.phase === 'pausedForHost' ? this.previousPhase : this.state.phase;
    this.state.editorSessionId = undefined;
    /* D-N3-13: `pausedForHost` stays an editing-phase rule; a v2 match pauses through its own mechanism. */
    if (this.isV2 && this.state.phase === 'playing') return;
    this.setPhase('pausedForHost');
  }

  private isRevoked(grant: RoomGrant): boolean {
    return (
      this.revokedJtis.has(grant.jti) ||
      this.revokedUsers.has(grant.sub) ||
      isDeviceRevoked(grant) ||
      (grant.iat ?? 0) <= (this.invalidatedUsers.get(grant.sub) ?? -1)
    );
  }

  private hasConnectedSession(userId: string): boolean {
    return this.clients.some((client) => clientGrant(client).sub === userId);
  }

  private removeSession(userId: string, sessionId: string, keepMember = false): boolean {
    const member = this.state.members.get(userId);
    if (member === undefined) return false;
    const index = member.sessions.indexOf(sessionId);
    if (index >= 0) member.sessions.splice(index, 1);
    member.connected = this.hasConnectedSession(userId);
    if (member.sessions.length === 0 && !keepMember) {
      this.state.members.delete(userId);
      this.lastSeenRev.delete(userId);
      this.readyUsers.delete(userId);
    }
    return member.sessions.length === 0;
  }

  private setPhase(phase: GameRoomState['phase']): void {
    if (phase !== 'playing') this.clearMatchPause();
    if (phase === 'editing' || phase === 'migrating') this.evictDevices();
    this.state.phase = phase;
    this.state.phaseAt = Date.now();
    if (phase === 'ended') this.matchAwayHolds.clear();
    // Each of them on his own account: the first may be back before the match begins, and another still away.
    for (const seat of phase === 'playing' ? this.state.seats : []) {
      if (!seat.forfeited && this.matchAwayHolds.has(seat.userId)) this.pauseSeat(seat, true, () => !seat.forfeited);
    }
  }

  private clearMatchPause(): void {
    this.matchEpochPausePending = false;
    this.matchProbeTimer?.clear();
    this.matchProbeTimer = undefined;
    this.matchResumeTimer?.clear();
    this.matchResumeTimer = undefined;
    const paused = this.state.matchPausedBy !== '';
    if (paused && this.state.epoch !== '' && (this.state.pausedAt !== 0 || this.matchUsesBarrier)) {
      const now = Date.now();
      if (this.state.pausedAt !== 0)
        Object.assign(this.state, resumeAt(this.state, Math.max(now, this.state.pausedAt)));
      const { epoch, startAt } = this.state;
      this.broadcast('net.resume', { epoch, tick: tickAt(this.state, now), startAt });
    }
    if (paused) this.broadcast('match.resumed', {});
    Object.assign(this.state, { matchPausedBy: '', matchPauseName: '', matchResumeAt: 0 });
    this.matchMenuPause = undefined;
    this.matchResumeRequested = false;
    this.matchPauseAcks.clear();
    this.matchPausePositions.clear();
    this.matchLateUsers.clear();
    this.matchUsesBarrier = false;
  }

  private armIdleTimer(): void {
    this.cancelIdleTimer();
    const seconds = this.timings[this.isV2 && this.state.epoch === '' ? 'lobbyIdleSec' : 'idleDisposeSec'];
    this.idleTimer = this.clock.setTimeout(() => void this.end('idle'), seconds * 1_000);
  }

  private cancelIdleTimer(): void {
    this.idleTimer?.clear();
    this.idleTimer = undefined;
  }

  private async end(reason: EndReason): Promise<void> {
    if (this.ending) return;
    this.ending = true;
    this.cancelIdleTimer();
    this.setPhase('ended');
    this.broadcast('ended', { reason });
    const callback = await postEnded({
      apiInternalUrl: this.runtime.apiInternalUrl,
      fetchFn: this.runtime.fetchFn,
      internalSecret: this.runtime.internalSecret,
      reason,
      retryMs: this.timings.callbackRetryMs,
      roomId: this.roomId,
      timeoutMs: this.timings.callbackTimeoutMs,
    });
    if (!callback.ok) {
      console.error(JSON.stringify({ event: 'ended-callback-failed', service: 'rooms', roomId: this.roomId, reason }));
    }
    this.clock.setTimeout(() => void this.disconnect(), 0);
  }
}

export function revokeDevice(deviceId: string): void {
  markDeviceRevoked(deviceId);
  for (const room of liveRooms.values()) room.evictDevices(deviceId);
}

export function roomCount(): number {
  return liveRooms.size;
}
