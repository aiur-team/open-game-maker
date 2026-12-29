import { createPath, type To } from 'react-router';

import type { AppRouter } from '../../app/app-router';
import { useConversation } from './conversation';

// #3972: an open task's window is an entry of the browser's history, over the page it was opened on. Back leaves the
// entry and so closes the window, Forward and a reload bring it back, and leaving for another page takes it away.
const KEY = '__ogmTaskWindow';

function held(): object | undefined {
  return (window.history.state as { [KEY]?: object } | null)?.[KEY];
}

function shown() {
  const { jobId, task, taskOwner, taskTab } = useConversation.getState();
  return jobId || task ? { jobId, task, taskOwner, taskTab } : undefined;
}

function adopt(): void {
  const entry = held();
  if (!entry) useConversation.getState().close();
  else if (JSON.stringify(entry) !== JSON.stringify(shown()))
    useConversation.setState({ jobId: undefined, task: undefined, ...entry });
}

export function keepConversationInHistory(router: AppRouter): AppRouter {
  /* The router rewrote the window's own entry, without saying that it holds the window. */
  let rewritten = false;
  const settle = () => {
    if (router.state.navigation.state !== 'idle') return;
    const open = shown();
    const entry = held();
    if (!open) {
      if (entry) window.history.back();
      return;
    }
    if (JSON.stringify(entry) === JSON.stringify(open)) return;
    const state = { ...(window.history.state as object | null), [KEY]: open };
    if (entry || rewritten) window.history.replaceState(state, '');
    else window.history.pushState(state, '');
    rewritten = false;
  };
  const later = () => void setTimeout(settle);
  /* Back may come as soon as the window shows, so its entry is there first. Closing waits: a navigation closes the
     window and then takes over its entry. */
  const changed = () => (shown() ? settle() : later());

  // The page under the window takes its entry's place, so that Back never has to be pressed twice.
  const navigate = router.navigate;
  router.navigate = ((to: number | To | null, options?: { replace?: boolean }) => {
    if (typeof to === 'number') return navigate(to);
    if (!held()) return navigate(to, options);
    const target = to === null || typeof to === 'string' ? (to ?? '') : createPath(to);
    const samePage = new URL(target, window.location.href).pathname === window.location.pathname;
    if (samePage && options?.replace) rewritten = shown() !== undefined;
    else useConversation.getState().close();
    return navigate(to, { ...options, replace: true });
  }) as AppRouter['navigate'];

  adopt();
  window.addEventListener('popstate', adopt);
  const unsubscribe = [useConversation.subscribe(changed), router.subscribe(later)];
  const dispose = router.dispose.bind(router);
  router.dispose = () => {
    window.removeEventListener('popstate', adopt);
    unsubscribe.forEach((stop) => stop());
    dispose();
  };
  return router;
}
