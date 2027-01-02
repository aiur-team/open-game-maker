import { expect, it, vi } from 'vitest';

import { openNewGameChat } from '../src/qa-voice-e2e.js';

/* A person who meets the offer to continue an older New Game begins a new one (#5135). */
it.each([
  ['opens Talk after Start over', 204, true, undefined],
  ['fails when Start over is refused', 500, true, 'Start over answered 500'],
  ['fails when New Game still does not open', 204, false, 'did not request its QA draft fixture'],
])(
  'meets the offer to continue an older New Game: %s',
  async (_name, status, opens, failure) => {
    let handler: ((route: unknown) => Promise<unknown>) | undefined;
    let offered = true;
    const draft = { request: () => ({ method: () => 'POST' }), fulfill: vi.fn(async () => {}) };
    const tap = vi.fn(async () => {
      offered = false;
    });
    const page = {
      goto: vi.fn(async () => {
        if (!offered && opens) await handler!(draft);
      }),
      locator: () => ({ waitFor: async () => {} }),
      getByRole: () => ({ isVisible: async () => offered, getByRole: () => ({ tap }) }),
      waitForResponse: async () => ({ ok: () => status < 400, status: () => status }),
    };
    const context = {
      route: async (_pattern: string, callback: typeof handler) => {
        handler = callback;
      },
    };
    const opened = openNewGameChat(
      page as unknown as Parameters<typeof openNewGameChat>[0],
      context as unknown as Parameters<typeof openNewGameChat>[1],
      'https://app.example.test',
      'd_qa-voice',
    );
    if (failure) await expect(opened).rejects.toThrow(failure);
    else await opened;
    expect(tap).toHaveBeenCalledOnce();
    expect(draft.fulfill).toHaveBeenCalledTimes(failure ? 0 : 1);
  },
  15_000,
);
