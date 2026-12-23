import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import { MenuShade } from '../features/game-menu/family/MenuPanel';
import { RequestsEntry } from '../features/game-menu/RequestsEntry';
import { leaveWindow, useWindowMenu } from '../features/worker-builds/window-menu';
import { LibraryMenu, type LibraryMenuRows } from './LibraryMenu';
import './window-menu.css';

type WindowMenuProps = LibraryMenuRows & {
  onRequests(): void;
  onActivity(): void;
  /** What shows under the rows: the resources, or a bug report. */
  detail(name: MenuDetail | undefined, onClose: () => void): ReactNode;
};
type MenuDetail = 'energy' | 'bug';

const lower = () => useWindowMenu.setState({ over: undefined });

/**
 * The menu over a task's window, whose Menu opened it. It is the same on every page, whose own menu stays as it is
 * underneath. Its X, Escape and a tap beside it go back to the window; what is chosen in it leads away from there.
 */
export function WindowMenu(props: WindowMenuProps) {
  const over = useWindowMenu((state) => state.over);
  const { pathname } = useLocation();
  useEffect(() => {
    useWindowMenu.setState({ available: true });
    return () => useWindowMenu.setState({ available: false, over: undefined });
  }, []);
  // A link can lead to another page without closing the menu first.
  useEffect(() => leaveWindow, [pathname]);
  return over ? <OpenWindowMenu {...props} count={over.count} /> : null;
}

function OpenWindowMenu({ count, onRequests, detail, ...rows }: WindowMenuProps & { count: number }) {
  const [shown, setShown] = useState<MenuDetail>();
  const closeButton = useRef<HTMLButtonElement>(null);
  // A press that began in the menu, such as selecting text, can end beside it.
  const beganBeside = useRef(false);
  useEffect(() => {
    closeButton.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      lower();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, []);
  return (
    <div className="studio-menu-control" data-menu="window" data-studio-menu-boundary>
      <MenuShade
        label="Menu"
        className="studio-menu-tray"
        data-gm-overlay-allowed
        onPointerDown={(event) => {
          beganBeside.current = event.target === event.currentTarget;
        }}
        onClick={(event) => {
          if (beganBeside.current && event.target === event.currentTarget) lower();
        }}
      >
        <LibraryMenu
          {...rows}
          closeRef={closeButton}
          requests={<RequestsEntry count={count} onClick={onRequests} />}
          onDetail={(name) => setShown((current) => (current === name ? undefined : name))}
          onDismiss={lower}
        >
          {/* A report that is sent after the resources were opened leaves them open. */}
          {detail(shown, () => setShown((current) => (current === 'bug' ? undefined : current)))}
        </LibraryMenu>
      </MenuShade>
    </div>
  );
}
