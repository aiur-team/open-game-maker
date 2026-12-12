import { requestsIsolatedGameShell } from '@ogm/contracts/browser';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { replacePlayDocument } from './routes/game/play-document';

import { App } from './app/App';
import { watchForNewDeploy } from './app/app-version';
import { applyHashRedirect } from './app/hashRedirect';
import { queryClient } from './app/query';
import { createAppRouter } from './app/router';
import { registerServiceWorker } from './app/sw-register';
import { installTestHook } from './app/testHook';
import { flushQueue, installErrorCapture } from './features/bug-report';
import { installTextScale } from './features/settings/text-scale';
import { installTelemetry } from './features/telemetry/telemetry';
import { initFocus, startGamepadPoller } from './lib/input';
import './tokens.css';
import './app/chrome.css';
import './app/reviews.css';

applyHashRedirect();
installTextScale();

const router = createAppRouter();
const gameDocument = new URL(window.location.href);
if (requestsIsolatedGameShell(gameDocument.pathname, gameDocument.searchParams)) {
  // A client-side route change cannot change the document's embedder policy.
  router.subscribe(({ location }) => {
    if (location.pathname === gameDocument.pathname) return;
    const target = new URL(gameDocument);
    target.pathname = location.pathname;
    target.search = location.search;
    target.hash = location.hash;
    replacePlayDocument(target);
  });
}
installTestHook(router);
registerServiceWorker();
if (import.meta.env.PROD) watchForNewDeploy();
installErrorCapture();
installTelemetry();
void flushQueue();
initFocus();
startGamepadPoller();

const root = document.querySelector('#root');
if (!root) throw new Error('missing #root');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
