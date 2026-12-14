import { Navigate, useLocation } from 'react-router';
import type { ScreenRoute } from '../../app/screen';

function CatalogueRedirect() {
  const location = useLocation();
  return <Navigate replace to={`/all/catalogue${location.search}`} />;
}

export const route: ScreenRoute = {
  path: '/catalogue',
  element: <CatalogueRedirect />,
  chrome: 'app',
  auth: 'required',
};
