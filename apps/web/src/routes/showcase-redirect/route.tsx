import { Navigate } from 'react-router';

import type { ScreenRoute } from '../../app/screen';

// Older bookmarks lead straight to the library, which owns the sign-in flow.
export const route: ScreenRoute = {
  path: '/g/showcase/:id',
  element: <Navigate replace to="/all" />,
  chrome: 'bare',
  auth: 'none',
};
