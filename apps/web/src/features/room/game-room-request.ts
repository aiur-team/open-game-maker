import { PROTOCOL_VERSION, gameToHostSchema, type AuthorityMode, type Envelope } from '@ogm/contracts/browser';
import { api, ApiError } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { joinRefusal } from '../../net/room-answer';
import { visibleTimeout } from '../../net/visible-timeout';
import { createRoom } from './create-room';
import type { CreatedRoom } from './InviteButton';
import { roomInviteReference } from './invite-reference';
import { rejectionAction } from './RoomEntry';

type Options = {
  gameId: string;
  branchId: string;
  buildId?: string;
  authorityMode?: AuthorityMode;
  minPlayers?: number;
  pauseOnDisconnect?: boolean;
  roomId?: string;
  activate(room: CreatedRoom, signal: AbortSignal): Promise<void>;
  leave(): Promise<void>;
  send(envelope: Envelope<string, unknown>): void;
  /** Opens a page of the app; the invite route loads the room's own build. */
  open?(path: string): void;
};

/** The match goes on while a player is in the menu, away or gone. */
export const playsOn = (game: { net?: { whenPlayerAway?: string } } | undefined): boolean =>
  game?.net?.whenPlayerAway === 'play-on';

/** What a frame's manifest says about its room: who is in charge, how many players it needs, and whether they wait. */
export function frameRoomFacts(
  manifest: { net?: { authority?: AuthorityMode; whenPlayerAway?: string }; minPlayers?: number } | undefined,
  authority?: AuthorityMode,
) {
  return {
    authorityMode: manifest?.net?.authority ?? authority,
    minPlayers: manifest?.minPlayers,
    ...(playsOn(manifest) ? { pauseOnDisconnect: false } : {}),
  };
}

/** Game requests use the same authenticated, invitation-only endpoints as the host UI. */
export async function handleGameRoomRequest(envelope: Envelope<string, unknown>, options: Options): Promise<boolean> {
  if (envelope.t !== 'net.room.create' && envelope.t !== 'net.room.join' && envelope.t !== 'net.room.leave')
    return false;
  const parsed = gameToHostSchema.safeParse(envelope);
  if (
    !parsed.success ||
    (parsed.data.t !== 'net.room.create' && parsed.data.t !== 'net.room.join' && parsed.data.t !== 'net.room.leave')
  )
    return true;
  const request = parsed.data;
  const { signal, stop } = visibleTimeout(25_000);
  const reply = (payload: object) =>
    options.send({
      v: 1,
      id: 'room-result',
      t: 'net.room.result',
      payload: { requestId: request.payload.requestId, ...payload },
    });
  try {
    if (request.t === 'net.room.leave') {
      await options.leave();
      reply({ ok: true });
      return true;
    }
    if (options.roomId) throw new Error('Already in a room');
    if (request.t === 'net.room.create') {
      if (!options.buildId) throw new Error('Game build unavailable');
      const room = await createRoom(
        options.gameId,
        {
          branchId: options.branchId,
          buildId: options.buildId,
          maxPlayers: request.payload.maxPlayers,
          minPlayers: options.minPlayers,
          ...(options.pauseOnDisconnect === undefined ? {} : { pauseOnDisconnect: options.pauseOnDisconnect }),
          protocol: PROTOCOL_VERSION,
          requireMatch: true,
          initialPhase: 'playing',
          ...(options.authorityMode ? { mode: options.authorityMode } : {}),
        },
        signal,
      );
      const invitation = await api<{ url: string }>(`/rooms/${encodeURIComponent(room.roomId)}/invites?link=short`, {
        method: 'POST',
        signal,
        json: {},
      });
      signal.throwIfAborted();
      await options.activate(room, signal);
      reply({ ok: true, invite: invitation.url });
    } else {
      if (!options.buildId) throw new Error('Game build unavailable');
      const reference = roomInviteReference(request.payload.invite);
      if (!reference) throw new Error('Invalid invitation');
      const expected = new URLSearchParams({
        gameId: options.gameId,
        branchId: options.branchId,
        buildId: options.buildId,
      });
      const room = await api<CreatedRoom>(`/join/${reference}?${expected}`, { signal }).catch((error: unknown) => {
        // The room plays another build than this page (a release came since it opened): its invite page loads that one.
        if (error instanceof ApiError && (error.body as { error?: unknown } | undefined)?.error === 'room_pin_mismatch')
          (options.open ?? ((path) => window.location.assign(path)))(`/join/${reference}`);
        throw error;
      });
      if (room.pin.gameId !== options.gameId) throw new Error('Invitation is for another game');
      signal.throwIfAborted();
      await options.activate(room, signal);
      reply({ ok: true });
    }
  } catch (error) {
    // The game learns only that it failed and asks for another invitation. For a full or closed room that is wrong.
    const refused = joinRefusal(error);
    if (refused && refused.code !== 'GRANT_INVALID') pushToast(rejectionAction(refused).message);
    reply({ ok: false, error: 'Room request failed' });
  } finally {
    stop();
  }
  return true;
}
