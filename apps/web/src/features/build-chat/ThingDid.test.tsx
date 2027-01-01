import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc, EditorContext } from '@ogm/contracts/browser';

import type { ApiInit } from '../../lib/api/client';
import type { PlacedThing } from '../editor/tools/placed-things';
import type { ThingsTools } from '../editor/chat-change/apply-things';
import { designServer } from '../editor/session-test-fixtures';
import { editorAssetDraftKey } from './asset-draft';
import { enterComposerText } from './composer.testing';
import { offerContext } from './context-draft';
import { GameConversation } from './GameConversation';
import type { GameConversationTurn } from './useGameConversation';

const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));

const at = '2027-01-01T12:00:00.000Z';
const context: EditorContext = { v: 1, rev: 4, build: 'b_1', mode: 'edit' };
const shipped: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
let leave = () => {};
afterEach(() => {
  leave();
  cleanup();
});

// #4482: "make that one blue" with two of a kind in the arena.
it('colours only the marked thing at once, says it, and takes it back with the top bar’s Undo', async () => {
  let depth = 0;
  const undo = vi.fn(() => void (depth -= 1));
  const one = (id: string) => ({ id, kind: 'imp', thing: {}, data: {} }) as unknown as PlacedThing;
  const tools: ThingsTools = {
    all: () => ['a', 'b'],
    thing: (id) => (id ? one(id) : undefined),
    marked: () => [],
    remove: vi.fn(),
    set: vi.fn(() => void (depth += 1)),
    copy: vi.fn(),
  };
  leave = offerContext(editorAssetDraftKey('g_1', 'main'), {
    chips: [],
    read: () => context,
    editor: {
      ...{ controls: [], sessionStore: designServer(shipped).store },
      ...{ things: () => tools, history: { depth: () => depth, undo } },
    },
  });
  const sent: Record<string, unknown>[] = [];
  const reports: unknown[] = [];
  const step = { who: { marks: [1] }, look: { tint: '#2f6bff' }, label: 'Imp', ids: ['b'] };
  const turn = (over: object) =>
    ({
      ...{ seq: 1, id: 't_1', requestId: 'r_1', message: 'make that one blue', sentAt: at, reply: 'Blue.' },
      ...{ repliedAt: at, proposal: null, jobId: null, admissionError: null, stopJobId: null, attachments: [] },
      ...over,
    }) as GameConversationTurn;
  api.mockImplementation(async (path, init) => {
    if (init?.method !== 'POST') return { messages: [], nextAfter: 0, takes: ['context', 'changes', 'things'] };
    const body = init.json as Record<string, unknown>;
    if (path.includes('/change')) return (reports.push(body), turn({ change: [step], ...body }));
    sent.push(body);
    return turn({ requestId: body.requestId, change: [step], changed: null });
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameConversation gameId="g_1" branchId="main" viewerId="owner" title="Forest" onOpenJob={vi.fn()} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('Loading conversation…')).toBeNull());
  fireEvent.click(enterComposerText('make that one blue'));

  const did = () => document.querySelector('.build-chat-did')?.textContent;
  await waitFor(() => expect(did()).toBe('Imp: Undo'));
  expect(sent).toMatchObject([{ changes: true, things: true }]);
  expect(tools.set).toHaveBeenCalledExactlyOnceWith(['b'], { thing: { tint: '#2f6bff' } });
  const changed = { did: 'look', ids: ['b'], field: 'tint', to: '#2f6bff' };
  await waitFor(() => expect(reports).toEqual([{ changed: [changed] }]));
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(did()).toBe('Undone'));
  expect(undo).toHaveBeenCalledOnce();
});
