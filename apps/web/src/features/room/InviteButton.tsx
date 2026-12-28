import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import type { AuthorityMode } from '@ogm/contracts/browser';

import { GlassButton, GlassDialog } from '../../components/glass';
import { pushToast } from '../../lib/notify/slice';
import { MENU_LOOKS, MenuRow } from '../game-menu/family/MenuRow';
import { shareInvite } from './share';
import { isRoomInviteHandoff } from './invite-scope';
import { prepareRoomInvite, type PendingRoomInvite, type RoomCreated, type RoomInvite } from './invite-attempt';
export type { CreatedRoom, PendingRoomInvite } from './invite-attempt';

type InviteButtonProps = {
  branchId: string;
  buildId: string;
  gameId: string;
  maxPlayers?: number;
  authorityMode?: AuthorityMode;
  minPlayers?: number;
  pauseOnDisconnect?: boolean;
  onRoomCreated?: RoomCreated;
  identityScope?: string;
  pendingRoom?: RefObject<PendingRoomInvite | undefined>;
  roomId?: string;
  initialPhase?: 'editing' | 'playing';
};

export function InviteButton({
  branchId,
  buildId,
  gameId,
  maxPlayers = 4,
  authorityMode,
  minPlayers,
  pauseOnDisconnect,
  onRoomCreated,
  identityScope,
  pendingRoom,
  roomId,
  initialPhase = 'playing',
}: InviteButtonProps) {
  const activeRef = useRef(true);
  const localPendingRoom = useRef<PendingRoomInvite | undefined>(undefined);
  const pending = pendingRoom ?? localPendingRoom;
  const scope = identityScope
    ? JSON.stringify([
        identityScope,
        gameId,
        branchId,
        buildId,
        maxPlayers,
        minPlayers,
        pauseOnDisconnect,
        authorityMode,
        initialPhase,
        roomId,
      ])
    : undefined;
  const token = useMemo(() => (scope === undefined ? undefined : { scope }), [scope]);
  const activeToken = useRef<typeof token>(undefined);
  const [busyToken, setBusyToken] = useState<typeof token>(undefined);
  const busy = token !== undefined && busyToken === token;
  const [confirmation, setConfirmation] = useState<string>();
  // Belongs to the account and the page's address, which names the room. `scope` also changes when the page connects to
  // that room or loses it for a moment, and neither may close the window with the link (#3897).
  const [storedInvitation, setInvitation] = useState<{ identityScope: string | undefined; invitation: RoomInvite }>();
  const invitation = storedInvitation?.identityScope === identityScope ? storedInvitation?.invitation : undefined;
  useLayoutEffect(() => {
    activeToken.current = token;
    if (isRoomInviteHandoff(pending.current, identityScope) && pending.current?.invitation && scope) {
      setInvitation({ identityScope, invitation: pending.current.invitation });
      pending.current = undefined;
    } else if (pending.current?.scope !== scope) pending.current = undefined;
    return () => {
      if (activeToken.current === token) activeToken.current = undefined;
    };
  }, [identityScope, pending, scope, token]);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const invite = async () => {
    if (busy || !token || activeToken.current !== token) return;
    setBusyToken(token);
    setConfirmation(undefined);
    const isCurrent = () => activeToken.current === token;
    try {
      const result = await prepareRoomInvite({
        gameId,
        branchId,
        buildId,
        maxPlayers,
        authorityMode,
        minPlayers,
        pauseOnDisconnect,
        initialPhase,
        roomId,
        scope: token.scope,
        pending,
        isCurrent,
        onRoomCreated,
      });
      if (result && isCurrent()) setInvitation({ identityScope, invitation: result });
    } catch {
      if (isCurrent()) pushToast('Could not share invite');
    } finally {
      if (activeRef.current) setBusyToken((current) => (current === token ? undefined : current));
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
      <MenuRow {...MENU_LOOKS.invite} label="Invite" disabled={busy || !token} onClick={invite} />
      {invitation ? (
        <GlassDialog title="Invite" onClose={() => setInvitation(undefined)} closeOnBackdrop>
          <p style={{ marginInline: 'var(--ogm-space-4)' }}>
            Room code <strong>{invitation.code}</strong>
          </p>
          <div style={{ display: 'grid', gap: 'var(--ogm-space-2)', marginInline: 'var(--ogm-space-4)' }}>
            <GlassButton tone="go" onClick={() => void share(invitation.url)}>
              Share link
            </GlassButton>
            <GlassButton onClick={() => setInvitation(undefined)}>Close</GlassButton>
            {confirmation ? <output aria-live="polite">{confirmation}</output> : null}
          </div>
        </GlassDialog>
      ) : null}
    </span>
  );
}
