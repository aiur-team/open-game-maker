import { useEffect, useRef, useState, type ReactNode } from 'react';
import { matchPath, Navigate, Outlet, useLocation, useNavigate } from 'react-router';

import { StudioPageHeader } from '../../app/StudioChrome';
import { AdminError, FreshSignIn, isTransientAdminError } from './AdminError';
import { AdminToolPage } from './AdminToolPage';
import { useAdminMe } from './api';
import { requireAdmin } from './guard';
import { registerAdminTestApi } from './test-state';
import './admin.css';
import './admin-mobile.css';

/** Tools that keep what is on screen when a role check gets no answer: a draft, or a message being read. */
const KEPT = ['mail', 'import'] as const;
/** Tools whose page this frames; the others frame their own. */
const TITLES: Record<string, string> = { builds: 'Build history', intake: 'Asset intake', invites: 'Game invites' };
const TOOLS = '/settings/tools';

/** Only an admin gets past it, and only with a recent sign-in. The API refuses on its own; this keeps the page honest. */
export function AdminGate({ children }: { children?: ReactNode }) {
  const me = useAdminMe();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const page = matchPath(`${TOOLS}/:tool/*`, pathname)?.params.tool;
  const tool = KEPT.find((kept) => kept === page) ?? null;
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

  const previousTool = lastAuthorizedTool.current;
  const keepOpenTool = transientRefetchError && previousTool?.tool === tool && previousTool.data === data;
  if (needsSignIn || isPending || (isError && !keepOpenTool)) {
    return (
      <>
        {page && <StudioPageHeader title="Settings" onBack={() => navigate(TOOLS)} />}
        {needsSignIn ? (
          <FreshSignIn />
        ) : isPending ? (
          <p className="admin-state">Loading…</p>
        ) : (
          <AdminError errors={[error]} />
        )}
      </>
    );
  }
  if (!authorized) return <Navigate replace to="/settings/account" />;
  const title = page && TITLES[page];
  if (!title) return children ?? <Outlet />;
  return (
    <AdminToolPage title={title} back={TOOLS}>
      <div className="admin-content">
        <Outlet />
      </div>
    </AdminToolPage>
  );
}
