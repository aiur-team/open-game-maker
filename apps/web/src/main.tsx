import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/App';
import 'virtual:screen-styles';
import { watchForNewDeploy } from './app/app-version';
import { applyHashRedirect } from './app/hashRedirect';
import { queryClient } from './app/query';
import { createAppRouter } from './app/app-router';
import { registerServiceWorker } from './app/sw-register';
import { installTestHook } from './app/testHook';
import { flushQueue, installErrorCapture } from './features/bug-report';
import { installTextScale } from './features/settings/text-scale';
import './features/settings/text-scale.css';
import { installTheme } from './features/settings/theme';
import { installTelemetry } from './features/telemetry/telemetry';
import { refreshAssetPass } from './lib/api/asset-pass';
import { retryRefusedMedia } from './lib/api/refused-media';
import { watchAwake } from './lib/awake';
import { initFocus, startGamepadPoller } from './lib/input';
import { preparePlayDocument, watchPlayDocument } from './routes/game/play-document';
import './fonts/fonts.css';
import './tokens.css';
import './home-screen.css';
import './links.css';
import './coming-soon.css';
import './app/chrome.css';
import './app/covered-page.css';
import './app/page-header.css';
import './app/menu-orb.css';
import './app/pinned-chrome.css';
import './app/reviews.css';
import './app/library-menu.css';

if (!preparePlayDocument()) {
  applyHashRedirect();
  installTextScale();
  installTheme();
  watchAwake();

  const opening = createAppRouter().then((router) => {
    watchPlayDocument(router, new URL(window.location.href), () => window.location.reload());
    installTestHook(router);
    return router;
  });
  registerServiceWorker();
  if (import.meta.env.PROD) watchForNewDeploy();
  installErrorCapture();
  installTelemetry();
  retryRefusedMedia();
  void flushQueue();
  initFocus();
  startGamepadPoller();

  const root = document.querySelector('#root');
  if (!root) throw new Error('missing #root');

  // Media and blob URLs built during the first render already carry the session's asset pass; a stalled request
  // only delays the first paint briefly.
  const pass = Promise.race([refreshAssetPass(), new Promise((resolve) => setTimeout(resolve, 1500))]);
  void Promise.all([opening, pass]).then(([router]) =>
    createRoot(root).render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <App router={router} />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
}
