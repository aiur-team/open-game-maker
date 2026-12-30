import { useEffect, useId, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { InstanceLogo } from '../../app/InstanceLogo';
import { GlassBoardButton, GlassBoardInput } from '../../components/glass';
import { isRoomCode, roomInviteReference } from '../../features/room/invite-reference';
import { TOWN_POSTER } from '../title/TitleTown';
import type { JoinRefusal } from './join-refusal';
import '../auth.css';
import '../signin/invite-signin.css';

/**
 * The card for a room code or an invite link (Join.dc.html). A refusal stands under its heading. While no code works,
 * the card asks for the link alone, and its button waits for one.
 */
export function RoomJoinForm({ refusal }: { refusal?: JoinRefusal }) {
  const inputId = useId();
  const [input, setInput] = useState(refusal?.retry ?? '');
  const [invalid, setInvalid] = useState(false);
  const [waited, setWaited] = useState(false);
  const navigate = useNavigate();
  const { search } = useLocation();

  const until = refusal?.codesLocked?.until;
  useEffect(() => {
    const left = (until ?? 0) - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setWaited(true), left);
    return () => clearTimeout(timer);
  }, [until]);

  const linkOnly = refusal?.codesLocked !== undefined && !waited;
  const reference = roomInviteReference(input);
  const works = reference !== undefined && !(linkOnly && isRoomCode(reference));
  const message = invalid ? 'Enter a room code or invite link' : waited ? undefined : refusal?.message;
  return (
    <main className="g plain-edge ji">
      <picture className="ji-town" aria-hidden="true">
        <source media="(orientation: portrait)" srcSet={`${TOWN_POSTER}-portrait.webp`} />
        <img src={`${TOWN_POSTER}-landscape.webp`} alt="" />
      </picture>
      <div className="ji-page">
        <InstanceLogo
          className="ji-logo"
          defaultSource="/brand/logo.webp"
          alt="Open Game Maker"
          width="1388"
          height="554"
        />
        <form
          className="pane ji-card"
          onSubmit={(event) => {
            event.preventDefault();
            if (works) void navigate(`/join/${reference}${search}`, { replace: true });
            else setInvalid(true);
          }}
        >
          <h1>Join room</h1>
          {message ? (
            <p className="auth-error" role="status">
              {message}
            </p>
          ) : null}
          <div className="field">
            <label htmlFor={inputId}>{linkOnly ? 'Invite link' : 'Room code or invite link'}</label>
            <GlassBoardInput
              id={inputId}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={2048}
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setInvalid(false);
              }}
              required
            />
          </div>
          <GlassBoardButton className="btn go block" disabled={linkOnly && !works} type="submit">
            Join room
          </GlassBoardButton>
        </form>
      </div>
    </main>
  );
}
