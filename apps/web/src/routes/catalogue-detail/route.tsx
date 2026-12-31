import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const CatalogueDetailScreen = lazyScreen(() => import('./CatalogueDetailScreen'), 'CatalogueDetailScreen');

export const route: ScreenRoute = {
  path: '/all/catalogue/asset/:assetId',
  element: <CatalogueDetailScreen />,
  chrome: 'app',
  auth: 'required',
};
