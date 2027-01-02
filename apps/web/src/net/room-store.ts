import type {
  DesignTx,
  JoinRejection,
  Membership,
  NetSeat,
  Phase,
  Presence,
  RoomPin,
  RoomState,
  ServerMessage,
  RoomClientMessage,
  RoomServerMessage,
} from '@ogm/contracts/browser';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

/** `waiting`: a match runs that lets nobody new in, and the page joins as soon as it is over (#3875). */
export type RoomStatus =
  'idle' | 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'rejected' | 'desynced' | 'ended';
export type RoomRole = 'host' | 'peer';
export type RoomIdentity = Extract<ServerMessage, { t: 'welcome' }>['you'];
/** Protocol 2 adds `abandoned` (every seat forfeited); the editor treats it as an ordinary ending. */
export type RoomEndedReason = Extract<ServerMessage, { t: 'ended' }>['reason'] | 'abandoned';

export type RoomController = {
  send(message: RoomClientMessage): void;
};

export type RoomStore = {
  status: RoomStatus;
  rejection?: JoinRejection;
  you?: RoomIdentity;
  role?: RoomRole;
  ownerId?: string;
  phase?: Phase;
  phaseAt?: number;
  playRev?: number;
  lastRev?: number;
  members: Record<string, Membership>;
  presence?: Presence;
  pin?: RoomPin;
  draft?: RoomState['draft'];
  maxPlayers?: number;
  ended?: RoomEndedReason;
  rttMs?: number;
  /** `running`: a match runs now. `hasStarted`: one has started since this page came in. */
  matchLobby?: { seats: readonly NetSeat[]; hasStarted: boolean; running?: boolean };
  /** `without`: the missing players the others voted to go on without; the countdown that follows is theirs. */
  matchPause?: { by: string; name: string; resumeAt: number; without?: readonly string[] };
  /** Players who are missing from the match, and who of the others has ticked to go on without them. */
  matchAway?: Omit<Extract<RoomServerMessage, { t: 'match.away' }>, 't'>;
  /** The seats whose input this page's match waits for now, as its game says (#3881). */
  matchWaiting?: readonly number[];
  /** The room has answered nothing for a while although the connection is open: this page's own line is the slow one. */
  quiet?: boolean;
  serverOffsetMs?: number;
  /** The match that ran in the room when this page last came in, '' for none. */
  epochAtWelcome?: string;
  bind(controller: RoomController): void;
  connection(status: RoomStatus): void;
  reject(rejection: JoinRejection): void;
  welcome(you: RoomIdentity, state: RoomState, epoch?: string): void;
  sync(state: RoomState): void;
  setRtt(rttMs: number): void;
  end(reason: RoomEndedReason): void;
  play(): void;
  edit(): void;
  kick(userId: string): void;
  setPresence(presence: Partial<Presence>): void;
  loadDraft(buildId: string, url: string): void;
  publishTransaction(tx: DesignTx): void;
};

export type RoomStoreApi = UseBoundStore<StoreApi<RoomStore>>;

export function createRoomStore(): RoomStoreApi {
  let controller: RoomController | undefined;
  return create<RoomStore>()((set, get) => ({
    status: 'idle',
    members: {},
    bind(next) {
      controller = next;
    },
    connection(status) {
      set({
        status,
        quiet: undefined,
        ...(status === 'connecting' ? { rejection: undefined, ended: undefined } : {}),
        ...(status === 'waiting' ? { matchPause: undefined, matchAway: undefined } : {}),
      });
    },
    reject(rejection) {
      set({ status: 'rejected', rejection });
    },
    welcome(you, state, epochAtWelcome) {
      const fresh = { status: 'connected', rejection: undefined, ended: undefined } as const;
      set({ you, epochAtWelcome, ...fresh, ...stateFields(state, you) });
    },
    sync(state) {
      set(stateFields(state, get().you));
    },
    setRtt(rttMs) {
      set({ rttMs });
    },
    end(ended) {
      set({ ended, phase: 'ended', status: 'ended' });
    },
    play() {
      controller?.send({ t: 'phase', to: 'playing' });
    },
    edit() {
      controller?.send({ t: 'phase', to: 'editing' });
    },
    kick(userId) {
      controller?.send({ t: 'kick', userId });
    },
    setPresence(p) {
      controller?.send({ t: 'presence', p });
    },
    loadDraft(buildId, url) {
      controller?.send({ t: 'draft.load', buildId, url });
    },
    publishTransaction(tx) {
      controller?.send({ t: 'design.tx', tx });
    },
  }));
}

function stateFields(state: RoomState, you?: RoomIdentity) {
  return {
    role:
      you === undefined ? undefined : state.editorSessionId === you.sessionId ? ('host' as const) : ('peer' as const),
    ownerId: state.ownerId,
    phase: state.phase,
    phaseAt: state.phaseAt,
    playRev: state.playRev,
    lastRev: state.lastRev,
    members: state.members,
    presence: state.presence,
    pin: state.pin,
    draft: state.draft,
    maxPlayers: state.maxPlayers,
  };
}

export const useRoom = createRoomStore();
