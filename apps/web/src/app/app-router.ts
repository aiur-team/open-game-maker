import { createElement } from 'react';
import { createBrowserRouter, createPath, matchRoutes, type RouteObject } from 'react-router';

import { keepConversationInHistory } from '../features/build-chat/conversation-history';
import { markAppLoaded, titleShown } from '../lib/title-start';
import { route as signIn } from '../routes/signin/route';
import { route as title } from '../routes/title/route';
import { screenRoutes } from './screen-routes';
import { RouteCrash } from './ScreenErrorBoundary';

export type AppRouter = ReturnType<typeof createBrowserRouter>;

/** The screens a new visitor sees first. They ship in the entry bundle; every other screen follows in its own. */
const firstRoutes = screenRoutes({ title: { route: title }, signIn: { route: signIn } });

const loadRoutes = () => import('./router').then((module) => module.screenRouteObjects);

export async function createAppRouter(load = loadRoutes, leave = (url: string) => window.location.assign(url)) {
  if (!matchRoutes(firstRoutes, window.location.pathname)) {
    markAppLoaded();
    // Without its bundle the screen says so and offers a reload, never a blank page.
    const failed: RouteObject[] = [{ path: '*', element: createElement(RouteCrash) }];
    return keepConversationInHistory(createBrowserRouter(await load().catch(() => failed)));
  }

  let added: Promise<void> | undefined;
  const addScreens = () =>
    (added ??= load().then(
      (routes) => router.patchRoutes(null, routes),
      (error: unknown) => {
        added = undefined;
        throw error;
      },
    ));
  const router = createBrowserRouter(firstRoutes, {
    patchRoutesOnNavigation: () =>
      addScreens().catch(() => {
        // The bundle is gone after a deploy, or the connection dropped: open the screen as a new page.
        const { location } = router.state.navigation;
        if (location) leave(createPath(location));
        return new Promise<void>(() => {});
      }),
  });
  void titleShown.then(addScreens).then(markAppLoaded, markAppLoaded);
  return keepConversationInHistory(router);
}
