import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const screens = () => import('./screens');
const EnergyAdmin = lazyScreen(screens, 'EnergyAdmin');
const ResourcesScreen = lazyScreen(screens, 'ResourcesScreen');
const AdminImport = lazyScreen(screens, 'AdminImport');
const AdminLayout = lazyScreen(screens, 'AdminLayout');
const AdminMail = lazyScreen(screens, 'AdminMail');
const Budgets = lazyScreen(screens, 'Budgets');
const Intake = lazyScreen(screens, 'Intake');
const Invites = lazyScreen(screens, 'Invites');
const Users = lazyScreen(screens, 'Users');
const BuildDetail = lazyScreen(screens, 'BuildDetail');
const BuildsList = lazyScreen(screens, 'BuildsList');
const UiLibrary = lazyScreen(() => import('./ui/UiLibrary'), 'UiLibrary');

export const route: ScreenRoute = {
  path: '/admin',
  element: <AdminLayout />,
  chrome: 'app',
  auth: 'required',
  children: [
    { path: '', element: <Users key="people" people /> },
    { path: 'invites', element: <Invites /> },
    { path: 'users', element: <Users /> },
    { path: 'budgets', element: <Budgets /> },
    { path: 'energy', element: <EnergyAdmin /> },
    { path: 'resources', element: <ResourcesScreen context="admin" /> },
    { path: 'builds', element: <BuildsList /> },
    { path: 'builds/:jobId', element: <BuildDetail /> },
    { path: 'intake', element: <Intake /> },
    { path: 'import', element: <AdminImport /> },
    { path: 'mail', element: <AdminMail /> },
    { path: 'mail/:messageId', element: <AdminMail /> },
    { path: 'ui', element: <UiLibrary /> },
  ],
};
