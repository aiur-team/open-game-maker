import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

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
  const { data: session } = useSession();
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
            navigate(session ? '/all' : `/signin?next=${encodeURIComponent('/all')}`);
          }}
        >
          Start
        </MenuButton>
      </FocusZone>
    </div>
  );
}

// a real or gamepad Enter on the focused button clicks it, so Norigin only moves focus here
function MenuButton({ onClick, children }: { onClick: () => void; children: string }) {
  const { ref } = useFocusable();
  return (
    <GlassButton ref={ref} tone="go" size="lg" block compactLandscape onClick={onClick}>
      {children}
    </GlassButton>
  );
}
