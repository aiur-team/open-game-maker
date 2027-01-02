import { useQuery } from '@tanstack/react-query';
import { useEffect, useId } from 'react';

import { GlassButton, GlassPane, GlassRow } from '../../components/glass';
import { api } from '../../lib/api/client';
import { playsOn } from './game-room-request';
import { losesRoom, MatchWaiting } from './MatchWaiting';
import { PhaseScreens } from './PhaseScreens';
import { RoomEntry } from './RoomEntry';
import type { RoomSession, RoomSessionSnapshot } from './session';
import { WatcherOverlay } from './WatcherOverlay';

type BranchLabel = { name: string; version: string };

type RoomLayerProps = {
  camera: 'follow' | 'free';
  gameTitle: string;
  /** A guest without edit access, who waits on a card while the host edits. */
  guestWaits?: boolean;
  lastSaveAt?: string;
  /** Fewest players a match needs; Start waits for them. */
  minPlayers?: number;
  onCamera(mode: 'follow' | 'free'): void;
  onLeave(): void;
  onMode(mode: 'play' | 'edit'): void;
  onSelection(ids: readonly string[]): void;
  session?: RoomSession;
  /** Whether this layer is the lobby before a match (`roomLobby`). */
  showLobby?: boolean;
  snapshot?: RoomSessionSnapshot;
};

/** The player reached this room from an invite or room link, not by staying in a game that opened one. */
export function isDirectRoomEntry(roomId: string | undefined, state: unknown): boolean {
  return roomId !== undefined && (state as { joinedRoom?: string } | null | undefined)?.joinedRoom === roomId;
}

/** Who shows the lobby until a match starts: a game that declares its own, or the app after a room link. */
export function roomLobby(
  roomId: string | undefined,
  state: unknown,
  game: { lobbyInGame?: boolean } | undefined,
): 'game' | 'app' | undefined {
  if (game?.lobbyInGame) return 'game';
  return isDirectRoomEntry(roomId, state) ? 'app' : undefined;
}

function lobbySeat(snapshot: RoomSessionSnapshot) {
  return snapshot.matchLobby?.seats.find((seat) => seat.userId === snapshot.you?.userId && !seat.spectator);
}

/** A player waits in the lobby, if there is one, seated and connected, until the match starts. */
export function showsMatchLobby(snapshot: RoomSessionSnapshot | undefined, hasLobby: boolean | undefined): boolean {
  const lobby = snapshot?.matchLobby;
  const localSeat = snapshot && lobbySeat(snapshot);
  return Boolean(
    hasLobby &&
    snapshot?.status === 'connected' &&
    snapshot.phase === 'playing' &&
    lobby &&
    !lobby.hasStarted &&
    localSeat?.connected &&
    !localSeat.forfeited,
  );
}

/**
 * Whether a match runs that others play with this player, in a room made for playing. The editor would stop it for all of
 * them (#3992), or take away the player whose device leads it. A room opened from the editor is for building and
 * playing together: there it takes everybody along.
 */
export function playsWithOthers(
  snapshot: RoomSessionSnapshot | undefined,
  room: { initialPhase?: 'editing' | 'playing' } | null | undefined,
  game: { net?: { authority?: string; whenPlayerAway?: string } } | undefined,
): boolean {
  const lobby = snapshot?.matchLobby;
  if (room?.initialPhase !== 'playing' || !lobby?.running) return false;
  if (game?.net?.authority !== 'per-seat' && !playsOn(game)) return false;
  return lobby.seats.some(({ userId, forfeited }) => userId !== '' && userId !== snapshot?.you?.userId && !forfeited);
}

export function RoomLayer({
  camera,
  gameTitle,
  guestWaits = false,
  lastSaveAt,
  minPlayers = 1,
  onCamera,
  onLeave,
  onMode,
  onSelection,
  session,
  showLobby,
  snapshot,
}: RoomLayerProps) {
  const titleId = useId();
  const watcher = !guestWaits && snapshot?.role === 'peer' && snapshot.phase === 'editing';
  const pin = snapshot?.pin;
  const branch = useQuery({
    queryKey: ['room-branch', pin?.gameId, pin?.branchId],
    queryFn: () =>
      api<BranchLabel>(
        `/games/${encodeURIComponent(pin?.gameId ?? '')}/branches/${encodeURIComponent(pin?.branchId ?? '')}`,
      ),
    enabled: watcher && pin !== undefined,
    retry: false,
  });

  useEffect(() => {
    if (snapshot?.phase === 'playing') onMode('play');
    if (snapshot?.phase === 'editing') onMode('edit');
  }, [onMode, snapshot?.phase]);

  if (snapshot === undefined) return null;
  const lobby = snapshot.matchLobby;
  const localSeat = lobbySeat(snapshot);
  if (session && lobby && localSeat && showsMatchLobby(snapshot, showLobby)) {
    const players = lobby.seats.filter((seat) => seat.userId && !seat.spectator);
    const live = players.filter((seat) => seat.connected && !seat.forfeited);
    // The room takes a start only from the first live seat, once every live seat is ready. That seat can be a guest's:
    // they may connect before the creator does.
    const canStart = live[0]?.seat === localSeat.seat;
    return (
      <section className="room-entry room-lobby" aria-labelledby={titleId}>
        <GlassPane strong className="room-phase-card">
          <h2 id={titleId}>{gameTitle} room</h2>
          <div className="room-lobby-players" role="list" aria-label="Players" aria-live="polite">
            {players.map((seat) => (
              <GlassRow key={seat.seat} role="listitem">
                <span>{seat.name}</span>
                <span>{!seat.connected ? 'Disconnected' : seat.ready ? 'Ready' : 'Waiting'}</span>
              </GlassRow>
            ))}
          </div>
          <div className="room-lobby-actions">
            <GlassButton
              tone="go"
              size="lg"
              pressed={localSeat.ready}
              onClick={() => session.send({ t: 'net.ready', ready: !localSeat.ready })}
            >
              Ready
            </GlassButton>
            {canStart ? (
              <GlassButton
                tone="go"
                size="lg"
                disabled={live.length < minPlayers || !live.every((seat) => seat.ready)}
                title={live.length < minPlayers ? `Needs ${minPlayers} players` : undefined}
                onClick={() => session.send({ t: 'net.start.request' })}
              >
                Start
              </GlassButton>
            ) : null}
            <GlassButton tone="danger" size="lg" onClick={onLeave}>
              Exit
            </GlassButton>
          </div>
        </GlassPane>
      </section>
    );
  }
  const ownerName =
    (snapshot.ownerId === undefined ? undefined : snapshot.members[snapshot.ownerId]?.name) ?? 'The host';

  return (
    <>
      <RoomEntry
        gameTitle={gameTitle}
        onLeave={onLeave}
        rejection={snapshot.rejection}
        status={losesRoom(snapshot) ? 'reconnecting' : snapshot.status}
      />
      <MatchWaiting snapshot={snapshot} />
      {watcher && snapshot.presence !== undefined && pin !== undefined ? (
        <WatcherOverlay
          branchName={branch.data?.name ?? pin.branchId}
          camera={camera}
          catchingUp={snapshot.status === 'desynced'}
          onCamera={onCamera}
          onSelection={onSelection}
          presence={snapshot.presence}
          version={branch.data?.version}
        />
      ) : null}
      {snapshot.phase === undefined ? null : (
        <PhaseScreens
          ended={snapshot.ended}
          /* While the connection is away, `RoomEntry` says so instead. */
          guestWaits={guestWaits && snapshot.status === 'connected'}
          lastSaveAt={lastSaveAt}
          onLeave={onLeave}
          ownerName={ownerName}
          phase={snapshot.phase}
          phaseAt={snapshot.phaseAt ?? Date.now()}
        />
      )}
    </>
  );
}
