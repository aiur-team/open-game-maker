import { lazyScreen } from '../../../app/lazy-screen';

const screens = () => import('./VersionsPage');
const MergeAddress = lazyScreen(screens, 'MergeAddress');
const ReleasesAddress = lazyScreen(screens, 'ReleasesAddress');
const VersionsPage = lazyScreen(screens, 'VersionsPage');

/** One window for versions, releases and merges. The last two keep their old addresses. */
export const versionsRoutes = [
  { path: 'versions', element: <VersionsPage /> },
  { path: 'releases', element: <ReleasesAddress /> },
  { path: 'merge/:planId?', element: <MergeAddress /> },
];
