import { useEffect } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import type { ScreenRoute } from '../../app/screen';
import { useSession } from '../../lib/api/session';
import { storeRoomGrant, type RoomGrant } from './grant-store';
import { InviteGap } from './InviteGap';
import { joinRefusal } from './join-refusal';
import { RoomJoinForm } from './RoomJoinForm';
import { useInvite } from './useInvite';

type JoinResponse = { kind: 'play'; gameId: string } | Omit<RoomGrant, 'expiresAt'>;

export function JoinScreen() {
  const { data: session, isPending: sessionPending } = useSession();
  const { inviteToken } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  /* location.key: reopening the same invite link is a new navigation and must retry a stuck or failed join. */
  const {
    accepted: joined,
    refused,
    failed,
    again,
  } = useInvite<JoinResponse>(
    session && !sessionPending && inviteToken ? `/join/${encodeURIComponent(inviteToken)}` : undefined,
    undefined,
    location.key,
  );

  useEffect(() => {
    if (sessionPending) return;
    if (session === null) {
      navigate(`/signin?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`, { replace: true });
      return;
    }
    if (!joined) return;
    if ('kind' in joined) {
      navigate(`/g/${encodeURIComponent(joined.gameId)}`, { replace: true });
      return;
    }
    storeRoomGrant(joined);
    const query = new URLSearchParams({ v: joined.pin.branchId, room: joined.roomId, mode: 'play' });
    if (new URLSearchParams(location.search).has('test')) query.set('test', '');
    navigate(`/g/${encodeURIComponent(joined.pin.gameId)}?${query.toString()}`, {
      replace: true,
      state: { joinedRoom: joined.roomId },
    });
  }, [joined, location.pathname, location.search, navigate, session, sessionPending]);

  if (failed) return <InviteGap again={again} />;
  if (!session) return null;
  if (!inviteToken) return <RoomJoinForm />;
  return refused ? <RoomJoinForm refusal={joinRefusal(refused, inviteToken)} /> : null;
}

export const route: ScreenRoute = {
  path: '/join/:inviteToken?',
  element: <JoinScreen />,
  chrome: 'bare',
  auth: 'required',
};
