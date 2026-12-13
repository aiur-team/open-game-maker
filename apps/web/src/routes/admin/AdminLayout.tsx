import { useEffect, useRef, useState } from 'react';
import { matchPath, Navigate, NavLink, Outlet, useLocation } from 'react-router';

import { resourcesOrigin } from '../settings/resources-location';
import { AdminError, FreshSignIn, isTransientAdminError } from './AdminError';
import { AdminTools } from './AdminTools';
import { useAdminMe } from './api';
import { requireAdmin } from './guard';
import { registerAdminTestApi } from './test-state';
import './admin.css';
import './admin-mobile.css';

const links = [
  ['.', 'Oversight'],
  ['invites', 'Invites'],
  ['users', 'Users'],
  ['budgets', 'Budgets'],
  ['energy', 'Resources'],
  ['builds', 'Builds'],
  ['intake', 'Intake'],
  ['ui', 'UI library'],
] as const;

export function AdminLayout() {
  const me = useAdminMe();
  const location = useLocation();
  const { pathname } = location;
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const tool = matchPath('/admin/mail/*', pathname) ? 'mail' : matchPath('/admin/import', pathname) ? 'import' : null;
  const { data, error, isError, isPending, isRefetchError } = me;
  const authorized = requireAdmin(data ?? null) === 'ok';
  const transientRefetchError = isRefetchError && isTransientAdminError(error);
  const lastAuthorizedTool = useRef<{ tool: NonNullable<typeof tool>; data: typeof data } | null>(null);

  useEffect(registerAdminTestApi, []);
  useEffect(() => {
    const onFreshSignIn = () => setNeedsSignIn(true);
    window.addEventListener('ogm:fresh-sign-in-required', onFreshSignIn);
    return () => window.removeEventListener('ogm:fresh-sign-in-required', onFreshSignIn);
  }, []);

  useEffect(() => {
    // Retain only the tool that was visible before the transient error.
    if (!tool || !authorized || needsSignIn || (isError && !transientRefetchError)) {
      lastAuthorizedTool.current = null;
    } else if (!isPending && !isError) {
      lastAuthorizedTool.current = { tool, data };
    } else if (lastAuthorizedTool.current?.tool !== tool || lastAuthorizedTool.current?.data !== data) {
      lastAuthorizedTool.current = null;
    }
  }, [authorized, data, isError, isPending, needsSignIn, tool, transientRefetchError]);

  if (needsSignIn) return <FreshSignIn />;
  if (isPending) return <p className="admin-state">Loading admin…</p>;
  const keepOpenTool =
    transientRefetchError && lastAuthorizedTool.current?.tool === tool && lastAuthorizedTool.current.data === data;
  if (isError && !keepOpenTool) return <AdminError errors={[error]} />;
  if (!authorized) return <Navigate replace to="/all" />;
  /* These screens lay out their own full-width pages. */
  if (tool || ['/admin/users', '/admin/energy', '/admin/ui'].some((path) => matchPath(path, pathname)))
    return <Outlet />;

  return (
    <div className="admin-shell">
      <header className="admin-head">
        <h1>Admin</h1>
      </header>
      <nav aria-label="Admin sections" className="admin-nav">
        {links.map(([to, label]) => (
          <NavLink key={to} end={to === '.'} to={to} state={to === 'energy' ? resourcesOrigin(location) : undefined}>
            {label}
          </NavLink>
        ))}
      </nav>
      {matchPath('/admin', pathname) && <AdminTools />}
      <div className="admin-content">
        <Outlet />
      </div>
    </div>
  );
}
