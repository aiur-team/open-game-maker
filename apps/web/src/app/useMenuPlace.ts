import { useEffect, useMemo, useState, type RefObject } from 'react';
import { leaveWindow, useWindowMenu } from '../features/worker-builds/window-menu';
import './window-menu.css';

/** The circle whose detail shows in the sheet under the row; one at a time. */
export type MenuSheet = 'volume' | 'bug' | 'builds' | 'energy';

/** The build list can hold the window that the menu stands over, so it stays. */
const atTop = (sheet?: MenuSheet) => (sheet === 'builds' ? sheet : undefined);

const lower = () => useWindowMenu.setState({ over: undefined });

/** What closes the menu, or leads back from one of its pages: the first of them in sight takes the focus. */
const menuControls = ['Close activity', 'Close menu', 'Back'].map((label) => `[aria-label="${label}"]`).join();

/** Where the studio menu stands, on its page or over the task's window whose Menu opened it, and what is open in it. */
export function useMenuPlace(pathname: string, menu: RefObject<HTMLElement | null>) {
  const overWindow = useWindowMenu((state) => state.over !== undefined);
  const [openPath, setOpenPath] = useState<string>();
  const [sheet, setSheet] = useState<MenuSheet>();
  useEffect(() => {
    useWindowMenu.setState({ available: true });
    return () => useWindowMenu.setState({ available: false, over: undefined });
  }, []);
  // A link can lead to another page without closing the menu first.
  useEffect(() => leaveWindow, [pathname]);
  useEffect(() => {
    if (!overWindow) return;
    setSheet(atTop);
    // The menu may have been open already, under the window, on one of its pages.
    const controls = [...(menu.current?.querySelectorAll<HTMLElement>(menuControls) ?? [])];
    controls.find((control) => !control.closest('[hidden]'))?.focus();
  }, [overWindow, menu]);
  const actions = useMemo(() => {
    const setOpen = (next: boolean) => {
      setOpenPath(next ? pathname : undefined);
      if (!next) lower();
    };
    return {
      setOpen,
      close() {
        leaveWindow();
        setOpen(false);
      },
      /** The menu's X, Escape and a tap beside it go back to the window. */
      dismiss() {
        if (!useWindowMenu.getState().over) return setOpen(false);
        setSheet(atTop);
        lower();
      },
      /** What opens in the menu itself leaves the window too, and the menu stays on its page. */
      stay() {
        if (!useWindowMenu.getState().over) return;
        setOpen(true);
        leaveWindow();
      },
    };
  }, [pathname]);
  return { ...actions, openPath, setOpenPath, open: openPath === pathname || overWindow, overWindow, sheet, setSheet };
}
