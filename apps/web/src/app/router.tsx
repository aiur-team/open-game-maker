import type { ReactNode } from 'react';
import { createBrowserRouter, matchPath, Navigate, useLocation, type RouteObject } from 'react-router';

import { BuildChatDock } from '../features/build-chat/BuildChatDock';
import { NameForm } from '../features/account/NameForm';
import { GlassPane } from '../components/glass/Glass';
import { isInvitePath } from '../features/room/invite-reference';
import { useSession } from '../lib/api/session';
import { useCapability } from '../lib/api/capability';
import { Toasts, useNotificationFeed } from '../lib/notify';
import { AccountGap, SessionGate, useGap } from './AccountGap';
import { RouteCrash, ScreenErrorBoundary } from './ScreenErrorBoundary';
import { GameMenuProvider } from './GameMenu';
import { gameRootMode, type ScreenRoute } from './screen';
import { StudioBackdrop, StudioLogo } from './StudioChrome';
import { StudioScrollEdge } from './StudioScrollEdge';
import { StudioMenu } from './StudioMenu';

type ScreenModule = { route?: ScreenRoute };

const modules = import.meta.glob('../routes/*/route.tsx', { eager: true }) as Record<string, ScreenModule>;

export const screenRouteObjects = collectScreenRoutes(modules);
export type AppRouter = ReturnType<typeof createBrowserRouter>;

export function createAppRouter() {
  return createBrowserRouter(screenRouteObjects);
}

export function collectScreenRoutes(routeModules: Record<string, ScreenModule>): RouteObject[] {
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

      if (screen.chrome === 'app') {
        element = (
          <AppChrome>
            <ScreenErrorBoundary>{element}</ScreenErrorBoundary>
          </AppChrome>
        );
      }
      if (screen.auth === 'required') {
        element = <RequireSession loading={screen.loading}>{element}</RequireSession>;
      } else if (screen.path === '/' || screen.path === '/play/:ref') {
        element = <RequireNameIfSignedIn>{element}</RequireNameIfSignedIn>;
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

function RequireNameIfSignedIn({ children }: { children: ReactNode }) {
  const { data: session, isPending } = useSession();
  if (isPending) return null;
  return session ? <RequireName>{children}</RequireName> : children;
}

function RequireName({ children }: { children: ReactNode }) {
  const account = useCapability();
  const gap = useGap(!account.data && account.isError, account.isPending);
  if (gap) return <AccountGap ask={account.refetch} />;
  if (account.isPending) return null;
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

function AppChrome({ children }: { children: ReactNode }) {
  const capability = useCapability();
  const canCreate = capability.data?.capability === 'creator';
  const { data: session } = useSession();
  useNotificationFeed(session?.user.id);
  const location = useLocation();
  let path = location.pathname;
  try {
    path = decodeURI(path);
  } catch {
    // An invalid URL cannot name a valid route.
  }
  const editingGame = new URLSearchParams(location.search).get('mode') === 'edit';
  const creatorPage =
    matchPath('/new', path) !== null ||
    matchPath('/all/activity', path) !== null ||
    matchPath('/all/catalogue', path) !== null ||
    matchPath('/all/catalogue/asset/:assetId', path) !== null ||
    (matchPath('/g/:gameId', path) !== null && editingGame) ||
    Boolean(
      matchPath('/game/:gameId/review/:commandId', path) ||
      matchPath('/:slug/review/:number', path) ||
      matchPath('/:slug/review', path) ||
      matchPath('/:slug/edit', path) ||
      matchPath('/g/:gameId/versions', path) ||
      matchPath('/g/:gameId/releases', path) ||
      matchPath('/g/:gameId/merge/:planId?', path),
    );
  if (creatorPage && capability.isPending) return null;
  if (creatorPage && !canCreate) return <Navigate replace to="/all" />;
  const gamePlay = gameRootMode(location.pathname, location.search) === 'play';
  return (
    <div className={`app-chrome${gamePlay ? ' is-game-playing' : ''}`}>
      <StudioBackdrop />
      <StudioScrollEdge />
      {!matchPath('/all/activity', path) && <StudioLogo />}
      <StudioMenu />
      <Toasts playActions={!gamePlay && !matchPath('/play/:ref', path)} />
      <main>{children}</main>
      <div id="chat-dock-slot">{canCreate && <BuildChatDock />}</div>
    </div>
  );
}
