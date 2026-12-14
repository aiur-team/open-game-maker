import type { ScreenRoute } from '../../app/screen';
import { CatalogueDetailScreen } from './CatalogueDetailScreen';

export const route: ScreenRoute = {
  path: '/all/catalogue/asset/:assetId',
  element: <CatalogueDetailScreen />,
  chrome: 'app',
  auth: 'required',
};
