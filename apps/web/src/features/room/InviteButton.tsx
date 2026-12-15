import { useEffect, useRef, useState } from 'react';

import { PROTOCOL_VERSION, type AuthorityMode, type RoomPin } from '@ogm/contracts/browser';

import { api } from '../../lib/api/client';
import { GlassButton, GlassDialog, GlassOrb } from '../../components/glass';
import { Icon } from '../../components/Icon';
import { pushToast } from '../../lib/notify/slice';
import { shareInvite } from './share';

export type CreatedRoom = {
  roomId: string;
  grant: string;
  pin: RoomPin;
  roomsUrl: string;
};

type InviteButtonProps = {
  branchId: string;
  buildId: string;
  gameId: string;
  maxPlayers?: number;
  authorityMode?: AuthorityMode;
  onRoomCreated?: (room: CreatedRoom) => void;
  roomId?: string;
  initialPhase?: 'editing' | 'playing';
};

type RoomInvite = { url: string; code: string };

export function InviteButton({
  branchId,
  buildId,
  gameId,
  maxPlayers = 4,
  authorityMode,
  onRoomCreated,
  roomId,
  initialPhase = 'playing',
}: InviteButtonProps) {
  const activeRef = useRef(true);
  const previousRoom = useRef(roomId);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<string>();
  const [invitation, setInvitation] = useState<RoomInvite>();

  useEffect(() => {
    if (previousRoom.current !== undefined && previousRoom.current !== roomId) setInvitation(undefined);
    previousRoom.current = roomId;
  }, [roomId]);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const invite = async () => {
    if (busy) return;
    setBusy(true);
    setConfirmation(undefined);
    try {
      const created =
        roomId === undefined
          ? await api<CreatedRoom>(`/games/${encodeURIComponent(gameId)}/rooms`, {
              method: 'POST',
              json: {
                branchId,
                buildId,
                maxPlayers,
                protocol: PROTOCOL_VERSION,
                initialPhase,
                ...(authorityMode ? { mode: authorityMode } : {}),
              },
            })
          : undefined;
      const id = created?.roomId ?? roomId!;
      const result = await api<RoomInvite>(`/rooms/${encodeURIComponent(id)}/invites`, {
        method: 'POST',
        json: {},
      });
      if (!activeRef.current) return;
      if (created) onRoomCreated?.(created);
      setInvitation(result);
    } catch {
      if (activeRef.current) pushToast('Could not share invite');
    } finally {
      if (activeRef.current) setBusy(false);
    }
  };

  async function share(url: string) {
    try {
      const result = await shareInvite(url);
      if (activeRef.current) setConfirmation(result.method === 'copy' ? 'Copied' : 'Shared');
    } catch (error) {
      if (activeRef.current && !(error instanceof DOMException && error.name === 'AbortError')) {
        pushToast('Could not share invite');
      }
    }
  }

  return (
    <span className="room-invite-control">
      <GlassOrb className="room-invite" aria-label="Invite" disabled={busy} onClick={invite}>
        <Icon name="link" />
      </GlassOrb>
      {invitation ? (
        <GlassDialog title="Invite" onClose={() => setInvitation(undefined)} closeOnBackdrop>
          <p>
            Room code <strong>{invitation.code}</strong>
          </p>
          <GlassButton tone="go" onClick={() => void share(invitation.url)}>
            Share link
          </GlassButton>
          <GlassButton onClick={() => setInvitation(undefined)}>Close</GlassButton>
          {confirmation ? <output aria-live="polite">{confirmation}</output> : null}
        </GlassDialog>
      ) : null}
    </span>
  );
}
