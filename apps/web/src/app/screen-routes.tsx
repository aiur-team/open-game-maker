import type { ComponentType, ReactNode } from 'react';
import { Navigate, useLocation, type RouteObject } from 'react-router';

import { NameForm } from '../features/account/NameForm';
import { GlassButton, GlassPane } from '../components/glass/Glass';
import { useSession } from '../lib/api/session';
import { useCapability } from '../lib/api/capability';
import { ScreenErrorBoundary } from './ScreenErrorBoundary';
import { GameMenuProvider } from './GameMenu';
import type { ScreenRoute } from './screen';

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
        element = <RequireSession>{element}</RequireSession>;
      } else if (screen.path === '/' || screen.path === '/play/:ref') {
        element = <RequireNameIfSignedIn pending={screen.pending}>{element}</RequireNameIfSignedIn>;
      }
      element = <GameMenuProvider>{element}</GameMenuProvider>;

      return {
        path: screen.path,
        element,
        children: screen.children?.map((child) => ({
          path: child.path,
          element: child.element,
        })),
      };
    });
}

function RequireSession({ children }: { children: ReactNode }) {
  const { data: session, isPending } = useSession();
  const location = useLocation();

  if (isPending) return null;
  if (session === null) {
    const next = encodeURIComponent(sessionReturnPath(location.pathname, location.search));
    return <Navigate replace to={`/signin?next=${next}`} />;
  }

  return <RequireName>{children}</RequireName>;
}

function RequireNameIfSignedIn({ children, pending }: { children: ReactNode; pending?: ReactNode }) {
  const { data: session, isPending } = useSession();
  if (isPending) return pending;
  return session ? <RequireName pending={pending}>{children}</RequireName> : children;
}

function RequireName({ children, pending }: { children: ReactNode; pending?: ReactNode }) {
  const account = useCapability();
  if (account.isPending) return pending;
  if (!account.data && account.isError)
    return (
      <div role="alert">
        Could not load your account.{' '}
        <GlassButton size="sm" onClick={() => void account.refetch()}>
          Try again
        </GlassButton>
      </div>
    );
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
  if (!pathname.startsWith('/join/')) params.delete('test');
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}`;
}
