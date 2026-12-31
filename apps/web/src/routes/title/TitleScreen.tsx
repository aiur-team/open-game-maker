import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

import { sessionUnanswered } from '../../app/AccountGap';
import { InstanceLogo } from '../../app/InstanceLogo';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassPlayIcon } from '../../components/glass/Glass';
import { useSession } from '../../lib/api/session';
import { FocusZone, useFocusable, useInitialFocus } from '../../lib/input';
import { onChange, set, status } from '../../lib/sound';
import { markTitleShown } from '../../lib/title-start';
import { TitleTown } from './TitleTown';
import { WarmGames } from '../games/WarmGames';
import './title.css';

export function TitleScreen({ townSrc }: { townSrc?: string }) {
  const { data: session, error, isPending, refetch } = useSession();
  const navigate = useNavigate();
  const enteringGames = useRef(false);
  const sound = useSyncExternalStore(onChange, status);
  useInitialFocus('title-menu');

  useEffect(() => {
    set('title');
    return () => {
      if (!enteringGames.current) set('off');
    };
  }, []);

  return (
    <div className="title-screen">
      <TitleTown active src={townSrc} />
      {session && <WarmGames userId={session.user.id} />}
      <h1 className="title-logo">
        <InstanceLogo
          defaultSource="/brand/logo.webp"
          alt="Open Game Maker"
          width="1388"
          height="554"
          onLoad={markTitleShown}
          onError={markTitleShown}
        />
      </h1>
      {sound === 'tap' && (
        <p className="title-sound">
          <Icon name="volume" className="title-sound-orb" />
          Tap for sound
        </p>
      )}
      <FocusZone id="title-menu" className="title-menu">
        <MenuButton
          accessibleName="Play"
          onClick={() => {
            if (session) {
              enteringGames.current = true;
              set('menu');
            }
            // Without an answer the games screen decides, because it waits for one (#3887).
            const unanswered = sessionUnanswered({ data: session, error });
            if (unanswered) void refetch();
            /* The same while the question is still open. */
            navigate(session || unanswered || isPending ? '/all' : `/signin?next=${encodeURIComponent('/all')}`);
          }}
        >
          <GlassPlayIcon />
        </MenuButton>
      </FocusZone>
    </div>
  );
}

// a real or gamepad Enter on the focused button clicks it, so Norigin only moves focus here
function MenuButton({
  accessibleName,
  onClick,
  children,
}: {
  accessibleName: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const { ref } = useFocusable();
  return (
    <GlassButton
      ref={ref}
      tone="go"
      size="lg"
      material="canvas"
      block
      compactLandscape
      aria-label={accessibleName}
      onClick={onClick}
    >
      {children}
    </GlassButton>
  );
}
