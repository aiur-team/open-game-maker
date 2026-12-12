import type { ScreenRoute } from '../../app/screen';
import { EnergyAdmin } from '../../features/energy/EnergyAdmin';
import { AdminLayout } from './AdminLayout';
import { AdminResourcesRoute } from './AdminResourcesRoute';
import { Budgets } from './Budgets';
import { Intake } from './Intake';
import { Invites } from './Invites';
import { Oversight } from './Oversight';
import { Users } from './Users';
import { BuildDetail } from './builds/BuildDetail';
import { BuildsList } from './builds/BuildsList';
import { UiLibrary } from './ui/UiLibrary';

export const route: ScreenRoute = {
  path: '/admin',
  element: <AdminLayout />,
  chrome: 'app',
  auth: 'required',
  children: [
    { path: '', element: <Oversight /> },
    { path: 'invites', element: <Invites /> },
    { path: 'users', element: <Users /> },
    { path: 'budgets', element: <Budgets /> },
    { path: 'energy', element: <AdminResourcesRoute /> },
    { path: 'energy/sources', element: <EnergyAdmin /> },
    { path: 'builds', element: <BuildsList /> },
    { path: 'builds/:jobId', element: <BuildDetail /> },
    { path: 'intake', element: <Intake /> },
    { path: 'ui', element: <UiLibrary /> },
  ],
};
