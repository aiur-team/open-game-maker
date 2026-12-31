import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router';

import { GlassMenuItem, GlassOrb, GlassTag } from '../components/glass';
import { activateGlassOnEnter } from '../components/glass/activation';
import { Icon } from '../components/Icon';
import { ResourceChip } from '../features/energy/ResourceChip';
import { keepTabInside } from '../features/game-menu/family/menu-focus';
import { AccountRows, MENU_ITEM_LINK } from './AccountRows';

/** The menu's rows, which are the same wherever it opens. */
export type LibraryMenuRows = {
  signedIn: boolean;
  canCreate: boolean;
  admin: boolean;
  signingOut: boolean;
  /** How many builds run. */
  building: number;
  catalogueState: unknown;
  /** Absent when the creator has no thread with the Executor. */
  onAsk?(): void;
  onSignOut(): void;
  /** A link was chosen. */
  close(): void;
};

type LibraryMenuProps = LibraryMenuRows &
  Omit<ComponentPropsWithoutRef<'div'>, 'children'> & {
    closeRef: Ref<HTMLButtonElement>;
    requests: ReactNode;
    onActivity(): void;
    onDetail(detail: 'energy' | 'bug'): void;
    onDismiss(): void;
    /** The menu is its own dialog; over a window its shade is one already. */
    dialog?: boolean;
    /** The detail that shows under the rows. */
    children?: ReactNode;
  };

/** The menu of the approved board (`menu()` in ticket 2956's round 4): on the games list, and over a task's window. */
export function LibraryMenu({
  signedIn,
  canCreate,
  admin,
  signingOut,
  building,
  catalogueState,
  onAsk,
  onSignOut,
  close,
  closeRef,
  requests,
  onActivity,
  onDetail,
  onDismiss,
  dialog,
  children,
  ...sheet
}: LibraryMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  /* Tab goes round in the menu, not on to the games behind it. A window's shade does this itself. */
  useEffect(() => (dialog && menu.current ? keepTabInside(menu.current) : undefined), [dialog]);
  const account = (
    <AccountRows
      admin={admin}
      signingOut={signingOut}
      onBug={() => onDetail('bug')}
      onSignOut={onSignOut}
      close={close}
    />
  );
  return (
    <div
      {...sheet}
      ref={menu}
      role={dialog ? 'dialog' : undefined}
      aria-label={dialog ? 'Menu' : undefined}
      /* The d-pad stays in the open menu instead of jumping to the page behind it. */
      data-controller-focus-scope={dialog || undefined}
      className="studio-menu-sheet studio-library-sheet"
      onKeyDown={activateGlassOnEnter}
    >
      <header className="studio-library-sheet-head">
        {canCreate ? <ResourceChip onToggle={() => onDetail('energy')} /> : null}
        <GlassOrb ref={closeRef} size="sm" aria-label="Close menu" onClick={onDismiss}>
          <Icon name="close" />
        </GlassOrb>
      </header>
      {!signedIn && !children ? (
        <GlassMenuItem className="ogm-studio-menu-item" onClick={() => onDetail('bug')}>
          <Icon name="bug" /> Report a problem
        </GlassMenuItem>
      ) : null}
      {canCreate ? (
        <>
          {requests}
          <div className="studio-library-places">
            <GlassMenuItem className="ogm-studio-menu-item" onClick={onActivity}>
              <Icon name="menuActivity" className="ogm-menu-activity-icon" /> Activity
              {building > 0 && (
                <GlassTag className="ogm-menu-count" aria-hidden="true">
                  {building}
                </GlassTag>
              )}
            </GlassMenuItem>
            <Link className={MENU_ITEM_LINK} to="/all/catalogue" state={catalogueState} onClick={close}>
              <Icon name="games" /> Catalogue
            </Link>
            {onAsk ? (
              <GlassMenuItem className="ogm-studio-menu-item" onClick={onAsk}>
                <Icon name="speak" /> Ask
              </GlassMenuItem>
            ) : null}
            {account}
          </div>
        </>
      ) : signedIn ? (
        <div className="studio-library-places">{account}</div>
      ) : null}
      {children}
    </div>
  );
}
