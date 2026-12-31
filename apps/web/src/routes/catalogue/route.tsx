import { lazyScreen } from '../../app/lazy-screen';
import type { ScreenRoute } from '../../app/screen';

const CatalogueScreen = lazyScreen(() => import('./CatalogueScreen'), 'CatalogueScreen');

export const route: ScreenRoute = {
  path: '/all/catalogue',
  element: <CatalogueScreen />,
  chrome: 'app',
  auth: 'required',
};
