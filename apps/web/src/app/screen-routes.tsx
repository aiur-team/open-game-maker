import { useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router';

import { NameForm } from '../features/account/NameForm';
import { GlassPane } from '../components/glass/Glass';
import { isInvitePath } from '../features/room/invite-reference';
import { KeptSessionContext } from '../lib/api/kept-session';
import { useSession } from '../lib/api/session';
import { useCapability } from '../lib/api/capability';
import { AccountGap, SessionGate, useGap, useSilence } from './AccountGap';
import { RouteCrash, ScreenErrorBoundary } from './ScreenErrorBoundary';
import { GameMenuProvider } from './GameMenu';
import { gameRootMode, type ScreenRoute } from './screen';
import { useKeptSession } from './useKeptSession';

export type ScreenModule = { route?: ScreenRoute };
type Chrome = ComponentType<{ children: ReactNode }>;

/** Wrap each screen in its session gate and shared providers; `AppChrome` frames the screens that ask for it. */
export function screenRoutes(routeModules: Record<string, ScreenModule>, AppChrome?: Chrome): RouteObject[] {
  return Object.entries(routeModules)
    .map(([filename, module]) => {
      if (!module.route) {
        throw new Error(`${filename} must export a route`);
      }

      return module.route;
    })
    .sort((left, right) => left.path.localeCompare(right.path))
    .map((screen) => {
      let element = screen.element;

      if (screen.chrome === 'app' && AppChrome) {
        element = (
          <AppChrome>
            <ScreenErrorBoundary>{element}</ScreenErrorBoundary>
          </AppChrome>
        );
      }
      if (screen.auth === 'required') {
        const Gate = screen.path === '/g/:gameId' ? RequirePlayer : RequireSession;
        element = <Gate loading={screen.loading}>{element}</Gate>;
      } else if (screen.path === '/' || screen.path === '/play/:ref') {
        // Only the title has something to show while an optional session is read.
        const loading = screen.path === '/' ? screen.loading : undefined;
        element = <RequireNameIfSignedIn loading={loading}>{element}</RequireNameIfSignedIn>;
      }
      // The title page needs no account, so it shows without an answer.
      if (screen.auth === 'required' || screen.path === '/play/:ref' || screen.path === '/signin') {
        element = <SessionGate>{element}</SessionGate>;
      }
      element = <GameMenuProvider>{element}</GameMenuProvider>;

      return {
        path: screen.path,
        element,
        errorElement: <RouteCrash />,
        children: screen.children?.map((child) => ({
          path: child.path,
          element: child.element,
        })),
      };
    });
}

/** A game that runs goes on when the sign-in ends (#4837). Every other screen asks for a new one. */
function RequirePlayer(props: { loading?: ReactNode; children: ReactNode }) {
  const { pathname, search } = useLocation();
  const kept = useKeptSession(useSession(), gameRootMode(pathname, search) === 'play');
  return (
    <KeptSessionContext value={kept}>
      <RequireSession {...props} />
    </KeptSessionContext>
  );
}

function RequireSession({ loading = null, children }: { loading?: ReactNode; children: ReactNode }) {
  const { data: session, isPending } = useSession();
  const location = useLocation();

  if (isPending) return loading;
  if (session === null) {
    const next = encodeURIComponent(sessionReturnPath(location.pathname, location.search));
    return <Navigate replace to={`/signin?next=${next}`} />;
  }

  return (
    <>
      <FirstAccountCheck>{loading}</FirstAccountCheck>
      <RequireName>{children}</RequireName>
    </>
  );
}

/** Fills the page while `RequireName` waits for the first answer. After a failed check that screen speaks for itself. */
function FirstAccountCheck({ children }: { children: ReactNode }) {
  const account = useCapability();
  return account.isPending && !account.errorUpdateCount ? children : null;
}

function RequireNameIfSignedIn({ children, loading = null }: { children: ReactNode; loading?: ReactNode }) {
  const { data: session, isPending } = useSession();
  /* A re-check reads as pending again for a signed-out visitor, so only the first answer is waited for. */
  const [answered, setAnswered] = useState(false);
  if (!isPending && !answered) setAnswered(true);
  /* The title needs no answer, so a silent server holds it back for a few seconds at most (#3890). */
  const slow = useSilence(Boolean(loading));
  const [unheard, setUnheard] = useState(false);
  const waiting = isPending && !answered;
  if (slow && waiting && !unheard) setUnheard(true);
  if (waiting && !slow) return loading;
  if (!session && !unheard) return children;
  /* A title that showed without an answer keeps this wrapper, so it is not built anew when the answer comes. */
  return (
    <RequireName
      signedIn={Boolean(session)}
      loading={slow ? children : loading}
      /* The title needs no account either. Play leads to screens that ask for it again. */
      unanswered={loading ? children : undefined}
    >
      {children}
    </RequireName>
  );
}

function RequireName({
  children,
  loading = null,
  signedIn = true,
  unanswered,
}: {
  children: ReactNode;
  loading?: ReactNode;
  signedIn?: boolean;
  /** What shows when the account check gets no answer, in place of the message about it. */
  unanswered?: ReactNode;
}) {
  const account = useCapability();
  const gap = useGap(signedIn && !account.data && account.isError, account.isPending);
  if (!signedIn) return children;
  if (gap) return unanswered ?? <AccountGap ask={account.refetch} />;
  if (account.isPending) return loading;
  if (account.data?.nameSetupRequired)
    return (
      <main className="auth-screen signin-screen">
        <GlassPane strong className="auth-card">
          <h1>Your name</h1>
          <NameForm />
        </GlassPane>
      </main>
    );
  return children;
}

function sessionReturnPath(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  if (!isInvitePath(pathname)) params.delete('test');
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}`;
}
