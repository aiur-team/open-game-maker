import { useCallback, useEffect, useRef, useState } from 'react';

import { apply, type DesignDoc, type Patch } from '@ogm/design-log/browser';
import type { AuthorityMode, Envelope, ServerMessage } from '@ogm/contracts';

import { api } from '../../lib/api/client';
import { createRoomConnection, type RoomConnection } from '../../net';
import { untilAnswered } from '../../net/room-answer';
import { roomGrantState, storeRoomGrant, type RoomGrant } from '../../routes/join/grant-store';
import type { GameFrameController } from '../editor/frame';
import { fromRoomClient, type RoomSession, type RoomSessionSnapshot } from './session';
import { fakeSession, type FakeRoomSession } from './testing/fake-session';
import { handleGameRoomRequest } from './game-room-request';
import type { CreatedRoom } from './InviteButton';

type RoomFrame = Pick<GameFrameController, 'sendRoomMessage'> & Partial<Pick<GameFrameController, 'state'>>;

type UseRoomRuntimeOptions = {
  frame?: RoomFrame;
  roomId?: string;
  testMode: boolean;
  canInspect?: boolean;
  gameId?: string;
  branchId?: string;
  buildId?: string;
  authorityMode?: AuthorityMode;
  minPlayers?: number;
  activateRoom?(room: CreatedRoom): void;
  cancelRoom?(): void;
};

export type RoomRuntime = {
  session?: RoomSession;
  snapshot?: RoomSessionSnapshot;
  handleGameMessage(envelope: Envelope<string, unknown>): void;
};

const joiningSnapshot: RoomSessionSnapshot = { status: 'connecting', members: {} };

const freshGrant = (roomId: string, wanted: () => boolean) =>
  untilAnswered(() => api<Omit<RoomGrant, 'expiresAt'>>(`/rooms/${encodeURIComponent(roomId)}/grant`), wanted);

export function useRoomRuntime(options: UseRoomRuntimeOptions): RoomRuntime {
  const { frame, roomId, testMode, canInspect } = options;
  const latest = useRef(options);
  latest.current = options;
  const roomRequestPending = useRef(false);
  const pendingActivation = useRef<
    { roomId: string; resolve(): void; reject(error: Error): void; cleanup(): void } | undefined
  >(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const pending = pendingActivation.current;
      if (pending) {
        pending.cleanup();
        pendingActivation.current = undefined;
        pending.reject(new Error('Room activation cancelled'));
      }
    };
  }, []);
  const connectionRef = useRef<RoomConnection | undefined>(undefined);
  const fakeRef = useRef<FakeRoomSession | undefined>(undefined);
  const [grantVersion, setGrantVersion] = useState(0);
  const [session, setSession] = useState<RoomSession>();
  const [snapshot, setSnapshot] = useState<RoomSessionSnapshot>();

  const handleGameMessage = useCallback((envelope: Envelope<string, unknown>) => {
    if (envelope.t === 'net.room.create' || envelope.t === 'net.room.join' || envelope.t === 'net.room.leave') {
      const current = latest.current;
      if (current.frame && current.gameId && current.branchId && current.activateRoom) {
        const wasPending = roomRequestPending.current;
        roomRequestPending.current = true;
        const requestFrame = current.frame;
        void handleGameRoomRequest(envelope, {
          gameId: current.gameId,
          branchId: current.branchId,
          buildId: current.buildId,
          authorityMode: current.frame.state?.().manifest?.net?.authority ?? current.authorityMode,
          ...(current.minPlayers === undefined ? {} : { minPlayers: current.minPlayers }),
          roomId: wasPending ? 'pending' : current.roomId,
          leave: async () => {
            if (wasPending) throw new Error('Room request already in progress');
            const connection = connectionRef.current;
            connectionRef.current = undefined;
            void connection?.destroy().catch(() => undefined);
            requestFrame.sendRoomMessage({ v: 1, id: 'room-detached', t: 'net.room.detached', payload: {} });
            current.cancelRoom?.();
          },
          activate: (room, signal) =>
            new Promise<void>((resolve, reject) => {
              if (
                !mounted.current ||
                latest.current.frame !== requestFrame ||
                room.pin.branchId !== current.branchId ||
                room.pin.buildId !== current.buildId
              ) {
                reject(new Error('Room build does not match the running game'));
                return;
              }
              const abort = () => {
                pendingActivation.current = undefined;
                if (mounted.current && latest.current.frame === requestFrame) current.cancelRoom?.();
                reject(new Error('Room connection timed out'));
              };
              if (signal.aborted) {
                abort();
                return;
              }
              signal.addEventListener('abort', abort, { once: true });
              pendingActivation.current = {
                roomId: room.roomId,
                resolve,
                reject,
                cleanup: () => signal.removeEventListener('abort', abort),
              };
              current.activateRoom?.(room);
            }),
          send: (message) => {
            if (mounted.current && latest.current.frame === requestFrame) requestFrame.sendRoomMessage(message);
          },
        }).finally(() => {
          if (!wasPending) roomRequestPending.current = false;
        });
      }
      return;
    }
    connectionRef.current?.forwarding.handleGameMessage(envelope);
  }, []);

  useEffect(() => {
    if (roomId === undefined) {
      if (!testMode) {
        fakeRef.current = undefined;
        setSession(undefined);
        setSnapshot(undefined);
        return;
      }
      const fake = fakeRef.current ?? fakeSession();
      fakeRef.current = fake;
      setSession(fake);
      const uninstall = installFakeHandle(fake, frame);
      return uninstall;
    }

    fakeRef.current = undefined;
    if (frame === undefined) {
      setSession(undefined);
      setSnapshot(joiningSnapshot);
      return;
    }

    const grant = roomGrantState();
    if (grant === null || grant.roomId !== roomId) {
      setSession(undefined);
      setSnapshot(joiningSnapshot);
      let active = true;
      void freshGrant(roomId, () => active).then((answer) => {
        if (!active || answer === undefined) return;
        if ('refused' in answer) return setSnapshot({ status: 'rejected', rejection: answer.refused, members: {} });
        if (answer.joined.roomId !== roomId) return;
        storeRoomGrant(answer.joined);
        setGrantVersion((version) => version + 1);
      });
      return () => {
        active = false;
      };
    }

    if (options.buildId !== undefined && options.buildId !== grant.pin.buildId) {
      setSession(undefined);
      setSnapshot(joiningSnapshot);
      return;
    }

    const connection = createRoomConnection({
      roomsUrl: grant.roomsUrl,
      bridge: { send: (envelope) => frame.sendRoomMessage(envelope) },
      syncDesign: canInspect === true || grant.initialPhase !== 'playing',
    });
    const nextSession = fromRoomClient(roomId, connection.client);
    connectionRef.current = connection;
    setSession(nextSession);
    void connection.client.join({ roomId, grant: grant.grant, pin: grant.pin, expiresAt: grant.expiresAt });

    return () => {
      if (connectionRef.current !== connection) return;
      connectionRef.current = undefined;
      /* A frame can remount on the same URL. Keep its seat eligible to reconnect. */
      void connection.destroy(!mounted.current || latest.current.roomId !== roomId).catch(() => undefined);
    };
  }, [canInspect, frame, grantVersion, options.buildId, roomId, testMode]);

  useEffect(() => {
    if (session === undefined) return;
    const publish = () => {
      const next = session.snapshot();
      setSnapshot(next);
      const pending = pendingActivation.current;
      if (
        pending &&
        pending.roomId === session.roomId &&
        ['connected', 'waiting', 'rejected', 'ended'].includes(next.status)
      ) {
        pendingActivation.current = undefined;
        pending.cleanup();
        // The game's own request would time out during a match, and the app's screen says what he waits for.
        if (next.status === 'connected' || next.status === 'waiting') pending.resolve();
        else {
          latest.current.cancelRoom?.();
          pending.reject(new Error(JSON.stringify(next.rejection)));
        }
      }
    };
    publish();
    return session.subscribe(publish);
  }, [session]);
  return { session, snapshot, handleGameMessage };
}

type FakeHandle = {
  state(): RoomSessionSnapshot;
  play(): void;
  edit(): void;
  leave(): Promise<void>;
  fake: {
    emit(message: ServerMessage): void;
    setState(state: Partial<RoomSessionSnapshot>): void;
    sent(): ReturnType<FakeRoomSession['sent']>;
  };
};

type HostWithRoom = NonNullable<Window['__ogmHost']> & { room?: FakeHandle };

function installFakeHandle(session: FakeRoomSession, frame?: RoomFrame): () => void {
  const host = window.__ogmHost as HostWithRoom | undefined;
  if (host === undefined) return () => undefined;
  const previous = host.room;
  let document: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
  let sequence = 0;
  const sendApply = (rev: number, patches: Patch[]) => {
    sequence += 1;
    frame?.sendRoomMessage({
      v: 1,
      id: `fake-room-design-${sequence}`,
      t: 'design.apply',
      payload: { rev, doc: document, patches },
    });
  };
  const handle: FakeHandle = {
    state: () => session.snapshot(),
    play: () => session.send({ t: 'phase', to: 'playing' }),
    edit: () => session.send({ t: 'phase', to: 'editing' }),
    leave: () => session.leave(),
    fake: {
      emit: (message) => {
        session.emit(message);
        if (message.t === 'welcome') {
          sendApply(message.state.lastRev, []);
        } else if (message.t === 'design.tx' && frame !== undefined) {
          const patches = normalizePatches(message.tx.patches);
          document = apply(document, patches);
          sendApply(message.tx.rev, patches);
        }
      },
      setState: (state) => session.setState(state),
      sent: () => session.sent(),
    },
  };
  host.room = handle;
  return () => {
    if (host.room !== handle) return;
    if (previous === undefined) delete host.room;
    else host.room = previous;
  };
}

function normalizePatches(patches: Extract<ServerMessage, { t: 'design.tx' }>['tx']['patches']): Patch[] {
  return patches.map((patch) => ({
    ...patch,
    path: Array.isArray(patch.path)
      ? patch.path
      : patch.path
          .slice(1)
          .split('/')
          .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~')),
  }));
}
