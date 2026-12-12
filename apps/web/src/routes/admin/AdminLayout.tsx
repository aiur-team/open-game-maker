import { AdminError, FreshSignIn } from './AdminError';
import { useEffect, useState } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router';

import { resourcesOrigin } from '../settings/resources-location';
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
  const [needsSignIn, setNeedsSignIn] = useState(false);

  useEffect(registerAdminTestApi, []);
  useEffect(() => {
    const onFreshSignIn = () => setNeedsSignIn(true);
    window.addEventListener('ogm:fresh-sign-in-required', onFreshSignIn);
    return () => window.removeEventListener('ogm:fresh-sign-in-required', onFreshSignIn);
  }, []);

  if (needsSignIn) return <FreshSignIn />;
  if (me.isPending) return <p className="admin-state">Loading admin…</p>;
  if (me.isError) return <AdminError errors={[me.error]} />;
  if (requireAdmin(me.data) === 'redirect') return <Navigate replace to="/all" />;
  /* These sections lay out their own full-width page. */
  if (['/admin/users', '/admin/energy', '/admin/ui'].includes(location.pathname.replace(/\/$/, ''))) return <Outlet />;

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
      <div className="admin-content">
        <Outlet />
      </div>
    </div>
  );
}
