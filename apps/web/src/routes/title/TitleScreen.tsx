import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

import { sessionUnanswered } from '../../app/AccountGap';
import { InstanceLogo } from '../../app/InstanceLogo';
import { Icon } from '../../components/Icon';
import { GlassButton } from '../../components/glass/Glass';
import { useSession } from '../../lib/api/session';
import { FocusZone, useFocusable, useInitialFocus } from '../../lib/input';
import { onChange, set, status } from '../../lib/sound';
import { TitleTown } from './TitleTown';
import { preloadGames } from '../games/gamesCache';
import './title.css';

export function TitleScreen({ townSrc }: { townSrc?: string }) {
  const { data: session, error, refetch } = useSession();
  const navigate = useNavigate();
  const enteringGames = useRef(false);
  const sound = useSyncExternalStore(onChange, status);
  useInitialFocus('title-menu');

  useEffect(() => preloadGames(session?.user.id), [session?.user.id]);

  useEffect(() => {
    set('title');
    return () => {
      if (!enteringGames.current) set('off');
    };
  }, []);

  return (
    <div className="title-screen">
      <TitleTown active src={townSrc} />
      <h1 className="title-logo">
        <InstanceLogo defaultSource="/brand/logo.webp" alt="Open Game Maker" width="1388" height="554" />
      </h1>
      {sound === 'tap' && (
        <p className="title-sound">
          <Icon name="volume" className="title-sound-orb" />
          Tap for sound
        </p>
      )}
      <FocusZone id="title-menu" className="title-menu">
        <MenuButton
          onClick={() => {
            if (session) {
              enteringGames.current = true;
              set('menu');
            }
            // Without an answer the games screen decides, because it waits for one (#3887).
            const unanswered = sessionUnanswered({ data: session, error });
            if (unanswered) void refetch();
            navigate(session || unanswered ? '/all' : `/signin?next=${encodeURIComponent('/all')}`);
          }}
        >
          <svg viewBox="0 0 24 24" width="1.2em" height="1.2em" aria-hidden="true">
            <path d="M8 5v14l11-7z" fill="currentColor" />
          </svg>
          Play
        </MenuButton>
      </FocusZone>
    </div>
  );
}

// a real or gamepad Enter on the focused button clicks it, so Norigin only moves focus here
function MenuButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  const { ref } = useFocusable();
  return (
    <GlassButton ref={ref} tone="go" size="lg" block compactLandscape onClick={onClick}>
      {children}
    </GlassButton>
  );
}
