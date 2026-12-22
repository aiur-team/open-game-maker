import { expect, it } from 'vitest';

import { openConversation, useConversation } from '../features/build-chat/conversation';
import { createAppRouter } from './router';

it("takes a task's window away together with the page it was opened on (#3972)", async () => {
  const router = createAppRouter();
  await router.navigate('/all');
  openConversation('j_1');
  await router.navigate('/all?menu=reviews');
  expect(useConversation.getState().jobId).toBe('j_1');
  await router.navigate('/settings');
  expect(useConversation.getState().jobId).toBeUndefined();
  router.dispose();
});
