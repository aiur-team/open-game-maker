import { AdminError, FreshSignIn } from './AdminError';
import { useEffect, useState } from 'react';
import { matchPath, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';

import { StudioPageHeader, useApprovedDesktopLayout } from '../../app/StudioChrome';
import { useAdminMe } from './api';
import { requireAdmin } from './guard';
import { registerAdminTestApi } from './test-state';
import './admin.css';
import './admin-mobile.css';

const links = [
  ['.', 'People'],
  ['invites', 'Invites'],
  ['users', 'Users'],
  ['budgets', 'Budgets'],
  ['energy', 'Minerals and Gas'],
  ['builds', 'Builds'],
  ['intake', 'Intake'],
  ['ui', 'UI library'],
] as const;

export function AdminLayout() {
  const me = useAdminMe();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const desktop = useApprovedDesktopLayout();
  const [needsSignIn, setNeedsSignIn] = useState(false);

  useEffect(registerAdminTestApi, []);
  useEffect(() => {
    const onFreshSignIn = () => setNeedsSignIn(true);
    window.addEventListener('ogm:fresh-sign-in-required', onFreshSignIn);
    return () => window.removeEventListener('ogm:fresh-sign-in-required', onFreshSignIn);
  }, []);

  const people = Boolean(matchPath('/admin', pathname));
  const approvedDesktop = desktop && people;
  const backPath = people ? '/all' : '/admin';
  if (needsSignIn || me.isPending || me.isError) {
    return (
      <>
        <StudioPageHeader title="Admin" onBack={() => navigate(backPath)} />
        {needsSignIn ? (
          <FreshSignIn />
        ) : me.isPending ? (
          <p className="admin-state">Loading admin…</p>
        ) : (
          <AdminError errors={[me.error]} />
        )}
      </>
    );
  }
  if (requireAdmin(me.data) === 'redirect') return <Navigate replace to="/all" />;
  /* The compact directory screens and the catalogue lay out their own full-width page. */
  const standalone = (people && !desktop) || matchPath('/admin/users', pathname) || matchPath('/admin/ui', pathname);
  const shell = approvedDesktop ? 'admin-shell admin-shell-desktop' : 'admin-shell';

  return (
    <>
      {!standalone && !approvedDesktop && <StudioPageHeader title="Admin" onBack={() => navigate(backPath)} />}
      <div className={standalone ? undefined : shell}>
        {approvedDesktop && (
          <header className="admin-head">
            <h1>Admin</h1>
          </header>
        )}
        {!standalone && (
          <nav aria-label="Admin sections" className="admin-nav">
            {links.map(([to, label]) => (
              <NavLink key={to} end={to === '.'} to={to}>
                {label}
              </NavLink>
            ))}
          </nav>
        )}
        <div className={standalone ? undefined : 'admin-content'}>
          <Outlet />
        </div>
      </div>
    </>
  );
}
