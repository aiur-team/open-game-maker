import { Outlet } from 'react-router';

import type { ScreenRoute } from '../../app/screen';
import { Moved } from '../settings/Moved';

const TOOLS = '/settings/tools';
const everyone = <Moved to="/settings/budget" query={{ for: 'everyone' }} />;

/** Admin is part of Settings now (#5123); its old addresses, in mails and bookmarks, open the new ones. */
export const route: ScreenRoute = {
  path: '/admin',
  element: <Outlet />,
  chrome: 'app',
  auth: 'required',
  children: [
    { path: '', element: <Moved to="/settings/people" /> },
    { path: 'users', element: <Moved to="/settings/people" /> },
    { path: 'budgets', element: everyone },
    { path: 'energy', element: everyone },
    { path: 'resources', element: everyone },
    { path: 'builds', element: <Moved to={`${TOOLS}/builds`} /> },
    { path: 'builds/:jobId', element: <Moved to={`${TOOLS}/builds/:jobId`} /> },
    { path: 'intake', element: <Moved to={`${TOOLS}/intake`} /> },
    { path: 'invites', element: <Moved to={`${TOOLS}/invites`} /> },
    { path: 'import', element: <Moved to={`${TOOLS}/import`} /> },
    { path: 'mail', element: <Moved to={`${TOOLS}/mail`} /> },
    { path: 'mail/:messageId', element: <Moved to={`${TOOLS}/mail/:messageId`} /> },
    { path: 'ui', element: <Moved to={`${TOOLS}/ui`} /> },
  ],
};
