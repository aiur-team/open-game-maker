import { useEffect, useId, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import type { ScreenRoute } from '../../app/screen';
import { GlassButton, GlassField, GlassInput, GlassPane } from '../../components/glass';
import { roomInviteReference } from '../../features/room/invite-reference';
import { api, ApiError } from '../../lib/api/client';
import { useSession } from '../../lib/api/session';
import { storeRoomGrant, type RoomGrant } from './grant-store';
import '../auth.css';
import '../signin/signin.css';

type JoinResponse = { kind: 'play'; gameId: string } | Omit<RoomGrant, 'expiresAt'>;

function errorCode(error: ApiError): string | undefined {
  if (typeof error.body !== 'object' || error.body === null || !('error' in error.body)) return undefined;
  const code = (error.body as { error?: unknown }).error;
  return typeof code === 'string' ? code : undefined;
}

function joinError(error: unknown, reference: string): string {
  if (!(error instanceof ApiError)) return 'Could not join right now';
  const code = errorCode(error);
  if (error.status === 410 && code === 'room_ended') return 'Room ended';
  if (error.status === 410)
    return /^[0-9]{4}$/.test(reference) ? 'Room code expired or invalid' : 'Link expired or already used';
  if (error.status === 403) return 'Not allowed';
  return 'Could not join right now';
}

function RoomJoinForm({ failure }: { failure: string | null }) {
  const inputId = useId();
  const [input, setInput] = useState('');
  const [invalid, setInvalid] = useState(false);
  const navigate = useNavigate();
  const { search } = useLocation();
  return (
    <main className="auth-screen signin-screen">
      <GlassPane strong className="auth-card">
        <h1>Join room</h1>
        <form
          className="signin-form"
          onSubmit={(event) => {
            event.preventDefault();
            const reference = roomInviteReference(input);
            if (reference) void navigate(`/join/${reference}${search}`, { replace: true });
            else setInvalid(true);
          }}
        >
          <GlassField id={inputId} label="Room code or invite link">
            <GlassInput
              id={inputId}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={2048}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setInvalid(false);
              }}
              required
            />
          </GlassField>
          {invalid || failure ? (
            <p className="auth-error" role="status">
              {invalid ? 'Enter a four-digit room code or invite link' : failure}
            </p>
          ) : null}
          <GlassButton tone="go" type="submit">
            Join room
          </GlassButton>
        </form>
      </GlassPane>
    </main>
  );
}

export function JoinScreen() {
  const { data: session, isPending: sessionPending } = useSession();
  const { inviteToken } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const next = `${location.pathname}${location.search}`;
    if (sessionPending) return;
    setFailure(null);
    if (session === null) {
      navigate(`/signin?next=${encodeURIComponent(next)}`, { replace: true });
      return;
    }
    if (!inviteToken) return;

    let active = true;
    void api<JoinResponse>(`/join/${encodeURIComponent(inviteToken)}`)
      .then((joined) => {
        if (!active) return;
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
      })
      .catch((error: unknown) => {
        if (!active) return;
        setFailure(joinError(error, inviteToken));
      });
    return () => {
      active = false;
    };
    /* location.key: reopening the same invite link is a new navigation and must retry a stuck or failed join. */
  }, [inviteToken, location.key, location.pathname, location.search, navigate, session, sessionPending]);

  if (session && (!inviteToken || (failure && /^[0-9]{4}$/.test(inviteToken)))) {
    return <RoomJoinForm failure={failure} />;
  }
  if (!failure) return null;
  return (
    <main aria-live="polite">
      <p role="status">{failure}</p>
    </main>
  );
}

export const route: ScreenRoute = {
  path: '/join/:inviteToken?',
  element: <JoinScreen />,
  chrome: 'bare',
  auth: 'required',
};
