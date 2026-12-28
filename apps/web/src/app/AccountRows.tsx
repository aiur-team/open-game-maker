import { Link } from 'react-router';

import { GlassMenuItem } from '../components/glass';
import { Icon } from '../components/Icon';

/* A router Link cannot be the library's menu row, so it carries the row's classes. */
export const MENU_ITEM_LINK = 'ogm-glass-row ogm-glass-menu-item ogm-studio-menu-item';

/** The menu rows of everyone who is signed in, players too. */
export function AccountRows({
  admin,
  signingOut,
  onBug,
  onSignOut,
  close,
}: {
  admin: boolean;
  signingOut: boolean;
  onBug(): void;
  onSignOut(): void;
  close(): void;
}) {
  return (
    <>
      <GlassMenuItem className="ogm-studio-menu-item" onClick={onBug}>
        <Icon name="bug" className="is-bug" /> Report a bug
      </GlassMenuItem>
      <Link className={MENU_ITEM_LINK} to="/settings" onClick={close}>
        <Icon name="menuSettings" /> Settings
      </Link>
      {admin ? (
        <Link className={MENU_ITEM_LINK} to="/admin" onClick={close}>
          <Icon name="menuAdmin" /> Admin
        </Link>
      ) : null}
      <GlassMenuItem className="ogm-studio-menu-item" disabled={signingOut} onClick={onSignOut}>
        <Icon name="menuSignOut" /> Sign out
      </GlassMenuItem>
    </>
  );
}
