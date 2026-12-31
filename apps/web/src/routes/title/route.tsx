import type { ScreenRoute } from '../../app/screen';
import { TitleScreen } from './TitleScreen';
import { TitlePoster } from './TitleTown';

export const route: ScreenRoute = {
  path: '/',
  element: <TitleScreen />,
  chrome: 'bare',
  auth: 'none',
  loading: <TitlePoster />,
};
