import type { ScreenRoute } from '../../app/screen';
import { CatalogueScreen } from './CatalogueScreen';

export const route: ScreenRoute = {
  path: '/all/catalogue',
  element: <CatalogueScreen />,
  chrome: 'app',
  auth: 'required',
};
