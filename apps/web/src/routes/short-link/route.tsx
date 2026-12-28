import { Navigate, useParams } from 'react-router';

import type { ScreenRoute } from '../../app/screen';
import { PlayLinkMessage } from '../play/PlayScreen';
import { playLinkDenial, useShortLink } from '../play/api';

/** `/s/<code>`: the page of ours that somebody shared. */
function ShortLink() {
  const { code = '' } = useParams();
  const link = useShortLink(code);
  if (link.isError) return <PlayLinkMessage denial={playLinkDenial(link.error)} />;
  return link.data ? <Navigate replace to={link.data.path} /> : null;
}

export const route: ScreenRoute = { path: '/s/:code', element: <ShortLink />, chrome: 'app', auth: 'required' };
