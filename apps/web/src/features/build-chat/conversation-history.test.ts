import { createBrowserRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import { closeConversation, openConversation, useConversation } from './conversation';
import { keepConversationInHistory } from './conversation-history';

afterEach(() => closeConversation());

const entry = () => (window.history.state as { __ogmTaskWindow?: { jobId: string } }).__ogmTaskWindow;

it("keeps a task's window while the page under it rewrites its own address, and takes it to no other (#3972)", async () => {
  const router = keepConversationInHistory(createBrowserRouter([{ path: '*', element: null }]));
  await router.navigate('/all/activity');
  openConversation('j_1');
  await vi.waitFor(() => expect(entry()?.jobId).toBe('j_1'));
  const steps = window.history.length;

  await router.navigate('/all/activity?game=g', { replace: true });
  await vi.waitFor(() => expect(entry()?.jobId).toBe('j_1'));
  expect(useConversation.getState().jobId).toBe('j_1');

  await router.navigate('/settings', { replace: true });
  expect(useConversation.getState().jobId).toBeUndefined();
  expect(entry()).toBeUndefined();
  expect(window.history.length).toBe(steps);
  router.dispose();
});
