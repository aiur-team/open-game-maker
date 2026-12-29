import { flushSync } from 'react-dom';
import { isRouteErrorResponse, RouterProvider } from 'react-router';

import type { AppRouter } from './app-router';
import { captureError } from '../features/bug-report';
import { ControllerKeyboard } from '../lib/input/ControllerKeyboard';

function flushRouterUpdate(callback: () => unknown): undefined {
  flushSync(callback);
  return undefined;
}

export function App({ router }: { router: AppRouter }) {
  return (
    <>
      <RouterProvider
        router={router}
        flushSync={flushRouterUpdate}
        onError={(error, { location, params }) => {
          // The router's own 404 is an unknown address, not a crash.
          if (isRouteErrorResponse(error)) return;
          captureError(error, { route: location.pathname, gameId: params.gameId });
        }}
      />
      <ControllerKeyboard />
    </>
  );
}
