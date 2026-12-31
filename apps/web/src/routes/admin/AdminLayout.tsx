import { useEffect, useRef, useState } from 'react';
import { matchPath, Navigate, Outlet, useLocation, useNavigate } from 'react-router';

import { StudioPageHeader } from '../../app/StudioChrome';
import { AdminError, FreshSignIn, isTransientAdminError } from './AdminError';
import { AdminSections, adminSection } from './AdminSections';
import { AdminToolPage } from './AdminToolPage';
import { useAdminMe } from './api';
import { requireAdmin } from './guard';
import { registerAdminTestApi } from './test-state';
import './admin.css';
import './admin-mobile.css';

export function AdminLayout() {
  const me = useAdminMe();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const tool = matchPath('/admin/mail/*', pathname)
    ? 'mail'
    : matchPath('/admin/import', pathname)
      ? 'import'
      : matchPath('/admin/resources', pathname)
        ? 'resources'
        : null;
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

  const people = Boolean(matchPath('/admin', pathname));
  const backPath = people ? '/all' : '/admin';
  const previousTool = lastAuthorizedTool.current;
  const keepOpenTool = transientRefetchError && previousTool?.tool === tool && previousTool.data === data;
  if (needsSignIn || isPending || (isError && !keepOpenTool)) {
    return (
      <>
        <StudioPageHeader title="Admin" onBack={() => navigate(backPath)} />
        {needsSignIn ? (
          <FreshSignIn />
        ) : isPending ? (
          <p className="admin-state">Loading admin…</p>
        ) : (
          <AdminError errors={[error]} />
        )}
      </>
    );
  }
  if (!authorized) return <Navigate replace to="/all" />;
  /* The tools, compact directory and catalogue lay out their own full-width pages. */
  if (tool) return <Outlet />;
  if (people || matchPath('/admin/users', pathname) || matchPath('/admin/ui', pathname)) return <Outlet />;
  return (
    <AdminToolPage title="Admin" back="/admin" tabs={<AdminSections section={adminSection(pathname)} rim="glass" />}>
      <div className="admin-content">
        <Outlet />
      </div>
    </AdminToolPage>
  );
}
