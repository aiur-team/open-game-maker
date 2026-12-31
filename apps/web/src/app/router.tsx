import type { ReactNode } from 'react';
import { matchPath, Navigate, useLocation, type RouteObject } from 'react-router';

import { BuildChatDock } from '../features/build-chat/BuildChatDock';
import { useSession } from '../lib/api/session';
import { useCapability } from '../lib/api/capability';
import { Toasts, useNotificationFeed } from '../lib/notify';
import { gameRootMode } from './screen';
import { screenRoutes, type ScreenModule } from './screen-routes';
import { StudioBackdrop, StudioLogo } from './StudioChrome';
import { StudioScrollEdge } from './StudioScrollEdge';
import { StudioMenu } from './StudioMenu';

const modules = import.meta.glob('../routes/*/route.tsx', { eager: true }) as Record<string, ScreenModule>;

export const screenRouteObjects = collectScreenRoutes(modules);

for (const { route } of Object.values(modules))
  if (route?.load && matchPath({ path: route.path, end: false }, window.location.pathname))
    route.load().catch(() => {});

export function collectScreenRoutes(routeModules: Record<string, ScreenModule>): RouteObject[] {
  return screenRoutes(routeModules, AppChrome);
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
