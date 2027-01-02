import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';

import { StudioPageHeader } from '../../app/StudioChrome';
import { GlassTabs } from '../../components/glass';
import { useCapability } from '../../lib/api/capability';
import { realRole } from '../../lib/api/view-as';
import { useControllerNavigation } from '../../lib/input/controller-navigation';
import kit from '../glass-kit.module.css';
import { lastTab, rememberTab, tabOf, tabPath, tabsFor } from './tabs';
import './settings.css';
import './settings-shell.css';

/** A tool opens as a page of its own, with Back to Tools. */
const isToolPage = (pathname: string) => /^\/settings\/tools\/[^/]/iu.test(pathname);

/** Remembered when it is chosen: whoever goes back before its page shows comes back to it all the same (#5267). */
function chooseTab(to: string) {
  const tab = tabOf(to);
  if (tab) rememberTab(tab);
}

/** Settings: one title, the tabs this role sees and the open tab. */
export function SettingsShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const account = useCapability();
  const role = account.data && realRole(account.data);
  const tab = tabOf(pathname);
  const visible = useMemo(() => tabsFor(role ?? 'player'), [role]);
  const allowed = !tab || visible.some(({ id }) => id === tab);
  const links = useMemo(() => visible.map(({ id, ...rest }) => ({ ...rest, to: tabPath(id) })), [visible]);
  const page = useRef<HTMLDivElement>(null);
  const goBack = useCallback(() => navigate('/all'), [navigate]);
  useControllerNavigation(page, !isToolPage(pathname), goBack);

  useEffect(() => {
    if (role && tab && allowed) rememberTab(tab);
  }, [role, tab, allowed]);

  // Until the role is known nothing is refused and nothing is shown.
  if (!allowed) return role ? <Navigate replace to={tabPath('account')} /> : null;
  if (isToolPage(pathname)) return <Outlet />;
  return (
    <div ref={page} className={`${kit.g} settings-screen settings-glass settings-shell`}>
      <div className={kit.glows} data-settings-glow aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <StudioPageHeader bar="top" title="Settings" onBack={goBack} />
      <div className="settings-shell-body">
        <GlassTabs label="Settings" tabs={links} onChoose={chooseTab} />
        <div className="settings-shell-content">
          <Outlet />
        </div>
      </div>
    </div>
  );
}

/** `/settings` opens the tab used last. */
export function LastSettingsTab() {
  const account = useCapability();
  return account.data ? <Navigate replace to={tabPath(lastTab(realRole(account.data)))} /> : null;
}
