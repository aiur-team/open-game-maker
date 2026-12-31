import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useLocation, useNavigationType } from 'react-router';

import { isDirectRoomEntry } from '../features/room/RoomLayer';
import type { BugCapture, BugReplay, FileBug, UnsentSlot } from '../features/game-menu/bug-capture';

export type GameMenuAction = {
  id: string;
  label: string;
  icon: string;
  disabled?: boolean;
  title?: string;
  checked?: boolean;
  /** The pause panel shows this action itself, so its More page leaves it out. */
  onPausePanel?: boolean;
  onSelect(): void;
};

export type GameMenuControls = {
  actions: GameMenuAction[];
  extras: ReactElement[];
  /** Game whose current screen verified creator ownership. */
  editorGameId?: string;
  bug?: {
    file: FileBug;
    readLog(): string;
    captureStills?(): Promise<BugCapture[]>;
    captureReplay?(): Promise<BugReplay | undefined>;
    unsent?: UnsentSlot;
    gameTitle?: string;
    version?: string;
    privateIssue?: boolean;
    errorCount?(): number;
    dictationOwner?: { gameId: string; creatorId: string };
  };
  /** The game is on its own menu screen (`host.pause.visible` false). */
  hideButton?: boolean;
};

type GameMenuState = {
  controls?: GameMenuControls;
  open: boolean;
  globalOpen: boolean;
  /** The pause panel's More page; while set, the studio tray renders inside it instead of over the game. */
  moreHost: HTMLElement | null;
  pausePanelVisible: boolean;
  /** A game with a host pause is on screen, so the Menu orb opens it. */
  hostsPlayMenu: boolean;
  setHostsPlayMenu: Dispatch<SetStateAction<boolean>>;
  setControls: Dispatch<SetStateAction<GameMenuControls | undefined>>;
  /** The page that the game asked for when it opened the menu. */
  askedPage?: 'more';
  setOpen(next: SetStateAction<boolean>, page?: 'more'): void;
  setGlobalOpen: Dispatch<SetStateAction<boolean>>;
  setMoreHost: Dispatch<SetStateAction<HTMLElement | null>>;
  setCloseLocked(locked: boolean): void;
  setPausePanelVisible: Dispatch<SetStateAction<boolean>>;
};

const GameMenuContext = createContext<GameMenuState | undefined>(undefined);

export function GameMenuProvider({ children }: { children: ReactNode }) {
  const [controls, setControls] = useState<GameMenuControls>();
  const [open, setOpenState] = useState(false);
  const [globalOpen, setGlobalOpenState] = useState(false);
  const closeLocked = useRef(false);
  const setCloseLocked = useCallback((locked: boolean) => {
    closeLocked.current = locked;
    if (locked) setGlobalOpenState(false);
  }, []);
  const [askedPage, setAskedPage] = useState<'more'>();
  const setOpen: GameMenuState['setOpen'] = useCallback((next, page) => {
    if (closeLocked.current) return;
    setAskedPage(page);
    setOpenState(next);
  }, []);
  const setGlobalOpen: Dispatch<SetStateAction<boolean>> = useCallback((next) => {
    if (closeLocked.current) return;
    setGlobalOpenState(next);
  }, []);
  const [moreHost, setMoreHost] = useState<HTMLElement | null>(null);
  const [pausePanelVisible, setPausePanelVisible] = useState(false);
  const [hostsPlayMenu, setHostsPlayMenu] = useState(false);
  const value = useMemo(
    () => ({
      controls,
      open,
      askedPage,
      globalOpen,
      moreHost,
      pausePanelVisible,
      hostsPlayMenu,
      setHostsPlayMenu,
      setControls,
      setOpen,
      setGlobalOpen,
      setMoreHost,
      setCloseLocked,
      setPausePanelVisible,
    }),
    [
      controls,
      open,
      askedPage,
      globalOpen,
      moreHost,
      pausePanelVisible,
      hostsPlayMenu,
      setOpen,
      setGlobalOpen,
      setCloseLocked,
    ],
  );
  return <GameMenuContext.Provider value={value}>{children}</GameMenuContext.Provider>;
}

/**
 * What somebody who only plays finds among the game's extras: inviting and joining, in a game that is played in rooms.
 * Whoever may play a game may host it, and the API lets nobody join who may not play it.
 */
export function playerExtras(extras: readonly ReactElement[] = []): ReactElement[] {
  return extras.filter(
    ({ key, props }) =>
      (key === 'room-join' || key === 'room-invite') && (props as { authorityMode?: string }).authorityMode,
  );
}

export function useOptionalGameMenu(): GameMenuState | undefined {
  return useContext(GameMenuContext);
}

export function useGameMenu(): GameMenuState {
  const menu = useContext(GameMenuContext);
  if (menu === undefined) throw new Error('useGameMenu must be used inside GameMenuProvider');
  return menu;
}

export function useGameMenuControls(controls: GameMenuControls | undefined): void {
  const menu = useGameMenu();
  useEffect(() => {
    menu.setControls(controls);
    return () => menu.setControls((current) => (current === controls ? undefined : current));
  }, [controls, menu.setControls]);
}

/**
 * What arriving at a page does to the studio menu. An invite from it (opened before the game's pause panel was up) hands
 * the player to the room's lobby; the menu closes with that handoff or it covers the lobby's Ready button (#3393). Back
 * from the game's assets opens the menu at the grid they were opened from (#3645); browser history returning to that
 * page later does not, as the menu was closed since.
 */
export function useMenuOnArrival(
  playView: boolean,
  gameId: string | undefined,
  setOpen: (open: boolean) => void,
): void {
  const { key, search, state } = useLocation();
  const restored = (state as { restoreCog?: unknown } | null)?.restoreCog;
  const restoreGrid = useNavigationType() === 'PUSH' && gameId !== undefined && restored === gameId;
  useLayoutEffect(() => {
    if (restoreGrid) setOpen(true);
  }, [restoreGrid, setOpen]);
  const handoff = playView && isDirectRoomEntry(new URLSearchParams(search).get('room') ?? undefined, state);
  useEffect(() => {
    if (handoff) setOpen(false);
  }, [handoff, key, setOpen]);
}
