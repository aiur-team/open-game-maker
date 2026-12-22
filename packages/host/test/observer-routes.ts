import type { IncomingMessage, ServerResponse } from 'node:http';

import { FRAME_OBSERVER, FRAME_OBSERVER_FILE } from '../../../services/games-host/src/frame-observer.js';

export function frameObserverRoute(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1:4174');
  const path = url.pathname;
  if (path.endsWith(`/${FRAME_OBSERVER_FILE}`)) {
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
    response.end(FRAME_OBSERVER);
    return { url, path, observer: null };
  }
  const observer =
    url.searchParams.get('frameObserver') === '2' ? `<script src="./${FRAME_OBSERVER_FILE}"></script>` : '';
  return { url, path, observer };
}
