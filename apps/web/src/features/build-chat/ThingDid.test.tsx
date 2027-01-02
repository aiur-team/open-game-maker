import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc, EditorContext } from '@ogm/contracts/browser';

import type { ApiInit } from '../../lib/api/client';
import type { ThingsTools } from '../editor/chat-change/apply-things';
import { designServer } from '../editor/session-test-fixtures';
import type { PlacedThing } from '../editor/tools/placed-things';
import { editorAssetDraftKey } from './asset-draft';
import { enterComposerText } from './composer.testing';
import { offerContext } from './context-draft';
import { GameConversation } from './GameConversation';
import { thingLine } from './ThingDid';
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

/** The chat beside an editor with two imps, whose answer to any message is this step (#4482). */
async function openChat(step: object, labels = { a: 'Big imp', b: 'Small imp' }, earlier = 0) {
  /* As the editor: it keeps the last 20 steps, and takes each in once the server has it. */
  let line: object[] = [];
  let queue = Promise.resolve();
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
  const mark = () => ({ id: line.at(-1), line });
  const settled = () => new Promise<ReturnType<typeof mark>>((resolve) => void queue.then(() => resolve(mark())));
  const act = () => {
    queue = queue.then(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      line = [...line, {}].slice(-20);
      listeners.forEach((listener) => listener());
    });
  };
  for (let n = 0; n < earlier; n += 1) act();
  await queue;
  const undo = vi.fn(async (id: unknown) => (await settled()).id === id && (act(), true));
  const one = (id: string) => ({ id, label: labels[id as 'a'], kind: 'imp', thing: {}, data: {} }) as PlacedThing;
  const tools: ThingsTools = {
    all: () => ['a', 'b'],
    thing: (id) => (id ? one(id) : undefined),
    marked: () => [],
    remove: vi.fn(act),
    set: vi.fn(act),
    copy: vi.fn(),
    moveBeside: vi.fn(async () => (act(), true)),
    selection: [],
  };
  leave = offerContext(editorAssetDraftKey('g_1', 'main'), {
    chips: [],
    read: () => context,
    editor: {
      ...{ controls: [], sessionStore: designServer(shipped).store },
      ...{ things: () => tools, history: { mark, settled, undo, subscribe } },
    },
  });
  const sent: Record<string, unknown>[] = [];
  const reports: unknown[] = [];
  const turn = (over: object) =>
    ({
      ...{ seq: 1, id: 't_1', requestId: 'r_1', message: 'that one', sentAt: at, reply: 'Done.', change: [step] },
      ...{ repliedAt: at, proposal: null, jobId: null, admissionError: null, stopJobId: null, attachments: [] },
      ...over,
    }) as GameConversationTurn;
  api.mockImplementation(async (path, init) => {
    if (init?.method !== 'POST') return { messages: [], nextAfter: 0, takes: ['context', 'changes', 'things'] };
    const body = init.json as Record<string, unknown>;
    if (path.includes('/change')) return (reports.push(body), turn(body));
    sent.push(body);
    return turn({ requestId: body.requestId, changed: null });
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameConversation gameId="g_1" branchId="main" viewerId="owner" title="Forest" onOpenJob={vi.fn()} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('Loading conversation…')).toBeNull());
  fireEvent.click(enterComposerText('that one'));
  return { tools, undo, act, sent, reports };
}
const did = () => document.querySelector('.build-chat-did')?.textContent;

it('colours only the marked thing at once, says it, and takes it back with the top bar’s Undo', async () => {
  const step = { who: { marks: [1] }, look: { tint: '#2f6bff' }, label: 'Imp', ids: ['b'] };
  const { tools, undo, sent, reports } = await openChat(step);
  await waitFor(() => expect(did()).toBe('Imp: Undo'));
  expect(sent).toMatchObject([{ changes: true, things: true }]);
  expect(tools.set).toHaveBeenCalledExactlyOnceWith(['b'], { thing: { tint: '#2f6bff' } });
  const changed = { did: 'look', ids: ['b'], field: 'tint', to: '#2f6bff' };
  await waitFor(() => expect(reports).toEqual([{ changed: [changed] }]));
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(did()).toBe('Undone'));
  expect(undo).toHaveBeenCalledOnce();
});

const blue = { who: { marks: [1] }, look: { tint: '#2f6bff' }, label: 'Imp', ids: ['b'] };
// #5285: with 20 steps kept, one more did not change their number.
it('offers Undo after many steps, and no longer once something else was changed', async () => {
  const { act } = await openChat(blue, undefined, 20);
  const button = await screen.findByRole('button', { name: 'Undo' });
  act();
  await waitFor(() => expect(button).not.toBeInTheDocument());
  expect(did()).toBe('Imp: ');
});

it('takes back nothing else while another change is being saved', async () => {
  const { act, undo } = await openChat(blue);
  const button = await screen.findByRole('button', { name: 'Undo' });
  act();
  fireEvent.click(button);
  await waitFor(() => expect(button).not.toBeInTheDocument());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(await undo.mock.results[0]!.value).toBe(false);
  expect(did()).toBe('Imp: ');
});

it('offers no Undo for a change that made no step, also not after the next one', async () => {
  const { act, tools } = await openChat({ who: { marks: [1] }, copy: { times: 1 }, label: 'Imp', ids: ['b'] });
  await waitFor(() => expect(did()).toBe('Copied Imp'));
  expect(tools.copy).toHaveBeenCalledOnce();
  await new Promise((resolve) => setTimeout(resolve, 10));
  act();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(did()).toBe('Copied Imp');
});

it('says what it moved, with Undo', async () => {
  const step = { who: { marks: [1] }, move: true, near: { marks: [2] }, label: 'Imp', ids: ['a'], nearId: 'b' };
  const { tools } = await openChat(step);
  await waitFor(() => expect(did()).toBe('Moved ImpUndo'));
  expect(tools.moveBeside).toHaveBeenCalledExactlyOnceWith(['a'], 'b');
  const did2 = { did: 'move' as const, ids: ['a', 'b'], kept: ['c'] };
  expect(thingLine({ ...step, move: true, label: '3 things' }, did2).words).toBe('Moved 2, 1 kept (locked)');
  expect(thingLine({ ...step, move: true }, { did: 'move', ids: [] }).words).toBe('Not moved');
});

it('asks "Which one?" instead of guessing, finishes on a tap, and drops it on Escape', async () => {
  const step = { who: { ask: true, kind: 'imp' }, remove: true, label: 'Imp' };
  const { tools, reports } = await openChat(step);
  expect(await screen.findByText('Which one?')).toBeVisible();
  expect(tools.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Small imp/u }));
  await waitFor(() => expect(did()).toBe('Removed ImpUndo'));
  expect(tools.remove).toHaveBeenCalledExactlyOnceWith(['b']);
  await waitFor(() => expect(reports).toEqual([{ changed: [{ did: 'remove', ids: ['b'] }] }]));
  cleanup();
  leave();

  // Two with the same name: only the words, and the tap on the canvas says which.
  const same = await openChat(step, { a: 'Imp', b: 'Imp' });
  expect(await screen.findByText('Which one? Tap it.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Imp/u })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(await screen.findByText('Not changed')).toBeVisible();
  expect(same.tools.remove).not.toHaveBeenCalled();
});
