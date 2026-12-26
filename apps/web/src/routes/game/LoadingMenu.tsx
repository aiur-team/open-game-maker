import { useEffect, useLayoutEffect, useRef, type ComponentProps } from 'react';

import { useGameMenu } from '../../app/GameMenu';
import { useSignOut } from '../../app/useSignOut';
import { MenuBugReportSheet } from '../../features/game-menu/BugReportSheet';
import { MenuPanel } from '../../features/game-menu/family/MenuPanel';
import { AccountMenuRows } from '../../features/game-menu/family/MenuRow';
import { PlayRoot } from '../../features/game-menu/family/PlayRoot';
import { AccessibilityPage } from '../../features/game-menu/family/SettingsPages';
import { focusMenuControl, moveMenuFocus } from '../../features/game-menu/family/menu-focus';
import { useGameSettings } from '../../features/settings/useGameSettings';
import { roomNote } from '../../features/room/RoomEntry';
import type { RoomSessionSnapshot } from '../../features/room/session';
import { openModals } from '../../lib/input/focus-dom';
import { pushToast } from '../../lib/notify/slice';
import type { PlatformHud } from './PlatformHud';
import { ACCESSIBILITY_PAGE, PlayMore } from './PlayMore';
import type { LoadingMenuPage } from './use-loading-menu';
import '../../features/game-menu/game-menu.css';
import './pause-menu.css';

/** What the pause menu needs whether the game runs or not. */
export type PlayMenuProps = Pick<
  ComponentProps<typeof PlatformHud>,
  | 'gameTitle'
  | 'resumeDisabled'
  | 'editDisabled'
  | 'playerOnly'
  | 'onLeave'
  | 'onRestart'
  | 'onEdit'
  | 'onMoreHost'
  | 'onResume'
>;

/** Who may edit from the pause menu, loading or running, and who only plays. */
export function playMenuAccess(
  me: { capability?: string; platformRole?: string } | undefined,
  verified: boolean,
  room: RoomSessionSnapshot | undefined,
  inRoom: boolean,
  inMatch: boolean,
): Pick<PlayMenuProps, 'editDisabled' | 'playerOnly'> {
  return {
    editDisabled: room?.role === 'peer' || (inRoom && room?.status !== 'connected') || (inMatch && 'after the match'),
    playerOnly:
      !verified || !(me?.capability === 'creator' || me?.platformRole === 'admin' || me?.platformRole === 'maintainer'),
  };
}

/** The pause menu of a game that is still loading: what doesn't need the running game (`PlatformHud`) works already. */
export function LoadingMenu({
  gameId,
  gameTitle = 'Game menu',
  admin,
  room,
  paused = false,
  page,
  setPage,
  resumeDisabled,
  editDisabled,
  playerOnly,
  onLeave,
  onRestart,
  onEdit,
  onMoreHost,
  onResume,
}: PlayMenuProps & {
  gameId: string;
  admin: boolean;
  room?: RoomSessionSnapshot;
  /** The game runs by now and waits behind this menu. */
  paused?: boolean;
  page: LoadingMenuPage;
  setPage(page: LoadingMenuPage): void;
}) {
  const { controls, setPausePanelVisible } = useGameMenu();
  const [settings, update] = useGameSettings(gameId);
  const { signingOut, handleSignOut } = useSignOut(() => pushToast('Sign out failed. Try again.'));
  const resumeRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    setPausePanelVisible(true);
    return () => setPausePanelVisible(false);
  }, [setPausePanelVisible]);

  useEffect(() => {
    const root = resumeRef.current?.disabled ? moreRef.current : resumeRef.current;
    return focusMenuControl(page === 'pause' ? root : backRef.current, page === 'pause');
  }, [page]);

  const bug = controls?.bug;
  if (page === 'bug' && bug) return <MenuBugReportSheet bug={bug} onBack={() => setPage('pause')} />;

  const back = () => setPage(page === 'a11y' ? 'more' : 'pause');
  // StudioMenu's rows are portaled into More, outside this React subtree.
  const listen = (shade: HTMLDivElement | null) => {
    if (!shade) return;
    const onKey = (event: KeyboardEvent) => {
      if (page !== 'a11y' || event.key === 'Tab') moveMenuFocus(event, true);
    };
    // Escape is the menu's wherever the keyboard is: a press beside its buttons takes it off them.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
      const top = openModals().at(-1);
      if (top && !shade.contains(top)) return;
      event.preventDefault();
      if (page !== 'pause') back();
      else if (!resumeDisabled) onResume();
    };
    shade.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onEscape);
    return () => {
      shade.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onEscape);
    };
  };
  const title = page === 'more' ? 'More' : page === 'a11y' ? ACCESSIBILITY_PAGE.title : gameTitle;
  return (
    <div
      ref={listen}
      className="platform-pause-shade mf mf-shade"
      data-gm-overlay-allowed
      data-gamepad-escape-target
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && page === 'pause' && !resumeDisabled) onResume();
      }}
    >
      <MenuPanel
        className="platform-pause-dialog"
        label={page !== 'pause' ? title : paused ? 'Paused' : 'Game menu'}
        title={title}
        onBack={page === 'pause' ? undefined : back}
        backRef={backRef}
      >
        {page === 'more' ? (
          <PlayMore pages={[ACCESSIBILITY_PAGE]} onPage={setPage} {...{ playerOnly, onMoreHost }}>
            <div className="mf-rows">
              <AccountMenuRows
                {...{ admin, signingOut }}
                signedIn
                rowClass="mf-row"
                onSignOut={() => void handleSignOut()}
              />
            </div>
          </PlayMore>
        ) : page === 'a11y' ? (
          <AccessibilityPage settings={settings} onChange={update} />
        ) : (
          <PlayRoot
            note={roomNote(room, gameTitle)}
            settings={settings}
            onSettings={update}
            resumeRef={resumeRef}
            moreRef={moreRef}
            {...{ resumeDisabled, editDisabled, onResume, onRestart, onLeave }}
            onEdit={playerOnly ? undefined : onEdit}
            onBug={bug ? () => setPage('bug') : undefined}
            onMore={() => setPage('more')}
          />
        )}
      </MenuPanel>
    </div>
  );
}
