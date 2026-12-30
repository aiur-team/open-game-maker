import { MergeAddress, ReleasesAddress, VersionsPage } from './VersionsPage';

/** One window for versions, releases and merges. The last two keep their old addresses. */
export const versionsRoutes = [
  { path: 'versions', element: <VersionsPage /> },
  { path: 'releases', element: <ReleasesAddress /> },
  { path: 'merge/:planId?', element: <MergeAddress /> },
];
