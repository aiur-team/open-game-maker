import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';
import { Moved } from './Moved';

const screens = () => import('./screens');
const SettingsShell = lazyScreen(screens, 'SettingsShell');
const LastSettingsTab = lazyScreen(screens, 'LastSettingsTab');
const AccountScreen = lazyScreen(screens, 'AccountScreen');
const DisplayTab = lazyScreen(screens, 'DisplayTab');
const AgentsTab = lazyScreen(screens, 'AgentsTab');
const BudgetTab = lazyScreen(screens, 'BudgetTab');
const ToolsTab = lazyScreen(screens, 'ToolsTab');

const adminScreens = () => import('../admin/screens');
const AdminGate = lazyScreen(adminScreens, 'AdminGate');
const AdminImport = lazyScreen(adminScreens, 'AdminImport');
const AdminMail = lazyScreen(adminScreens, 'AdminMail');
const BuildDetail = lazyScreen(adminScreens, 'BuildDetail');
const BuildsList = lazyScreen(adminScreens, 'BuildsList');
const Intake = lazyScreen(adminScreens, 'Intake');
const Invites = lazyScreen(adminScreens, 'Invites');
const Users = lazyScreen(adminScreens, 'Users');
const UiLibrary = lazyScreen(() => import('../admin/ui/UiLibrary'), 'UiLibrary');

export const route: ScreenRoute = {
  path: '/settings',
  element: <SettingsShell />,
  children: [
    { path: '', element: <LastSettingsTab /> },
    { path: 'account', element: <AccountScreen /> },
    { path: 'display', element: <DisplayTab /> },
    { path: 'agents', element: <AgentsTab /> },
    { path: 'budget', element: <BudgetTab /> },
    { path: 'people', element: <AdminGate />, children: [{ path: '', element: <Users /> }] },
    {
      path: 'tools',
      element: <AdminGate />,
      children: [
        { path: '', element: <ToolsTab /> },
        { path: 'builds', element: <BuildsList /> },
        { path: 'builds/:jobId', element: <BuildDetail /> },
        { path: 'intake', element: <Intake /> },
        { path: 'invites', element: <Invites /> },
        { path: 'import', element: <AdminImport /> },
        { path: 'mail', element: <AdminMail /> },
        { path: 'mail/:messageId', element: <AdminMail /> },
        { path: 'ui', element: <UiLibrary /> },
      ],
    },
    /* Addresses from before the tabs. */
    { path: 'devices', element: <Moved to="/settings/account" /> },
    { path: 'energy', element: <Moved to="/settings/budget" query={{ for: 'me' }} /> },
  ],
  chrome: 'app',
  auth: 'required',
};
