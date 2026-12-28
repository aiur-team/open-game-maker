import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc, EditorContext } from '@ogm/contracts/browser';

import { ApiError, type ApiInit } from '../../lib/api/client';
import { UNSAVED_EDITS } from '../../lib/unsaved-edits';
import { designServer } from '../editor/session-test-fixtures';
import { createIntent } from '../editor/transactions';
import { editorAssetDraftKey } from './asset-draft';
import { enterComposerText } from './composer.testing';
import { offerContext } from './context-draft';
import { GameConversation } from './GameConversation';
import { buildChatJob } from './test-fixtures';
import type { GameConversationTurn } from './useGameConversation';

const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));

const at = '2026-12-27T21:00:00.000Z';
const shipped: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
const speed = {
  ...{ id: 'hero.speed', label: 'Speed', scope: 'global', path: '/globals/hero.speed', default: 3 },
  widget: { kind: 'slider', min: 0, max: 5, step: 0.5 },
} as ControlDecl;
const context: EditorContext = { v: 1, rev: 4, build: 'b_1', mode: 'edit' };
const faster: Partial<GameConversationTurn> = {
  reply: 'A bit faster.',
  change: [{ control: 'hero.speed', label: 'Speed', from: 3, times: 1.15 }],
  changed: null,
};
const plan = { ...buildChatJob().plan, title: 'Gate dragon' };
const dragon: Partial<GameConversationTurn> = {
  ...{ reply: 'A dragon it is.', proposal: { kind: 'feature', complexity: 2, plan }, jobId: 'j_1' },
};

let leave = () => {};
beforeEach(() => {
  localStorage.clear();
  api.mockReset();
});
afterEach(() => {
  leave();
  cleanup();
});

/** The chat beside an open editor. `answers` are what the server makes of each message, in turn. */
function openChat({
  answers = [],
  stored = [],
  takes = ['context', 'changes'],
  label = 'Speed',
  task = {},
}: {
  answers?: Partial<GameConversationTurn>[];
  stored?: Partial<GameConversationTurn>[];
  takes?: string[];
  label?: string;
  /** What a press on "Make it a task" leaves of the change. */
  task?: Partial<GameConversationTurn>;
}) {
  const { store } = designServer(shipped);
  leave = offerContext(editorAssetDraftKey('g_1', 'main'), {
    ...{ chips: [], read: () => context, editor: { controls: [{ ...speed, label }], sessionStore: store } },
  });
  const sent: Record<string, unknown>[] = [];
  const reports: unknown[] = [];
  let seq = 0;
  const turn = (over: object): GameConversationTurn => ({
    ...{ seq: ++seq, id: `turn_${seq}`, requestId: `r_${seq}`, message: 'a bit faster', sentAt: at, reply: 'Hi' },
    ...{ repliedAt: at, proposal: null, jobId: null, admissionError: null, stopJobId: null, attachments: [], ...over },
  });
  const history = stored.map(turn);
  api.mockImplementation(async (path, init) => {
    if (path === '/jobs/j_1') return { ...buildChatJob(), id: 'j_1', state: 'running', stageText: 'Building' };
    if (init?.method !== 'POST')
      return { messages: path.endsWith('after=0') ? history : [], nextAfter: history.length, takes };
    const body = init.json as Record<string, unknown>;
    if (path.includes('/change')) {
      reports.push(body);
      return turn({
        ...faster,
        requestId: String(sent.at(-1)?.requestId ?? 'r_1'),
        seq: 1,
        ...(body.task ? { ...dragon, ...task } : body),
      });
    }
    sent.push(body);
    return turn({ ...body, ...answers[sent.length - 1] });
  });
  const onOpenJob = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GameConversation gameId="g_1" branchId="main" viewerId="owner" title="Forest" onOpenJob={onOpenJob} />
    </QueryClientProvider>,
  );
  const say = async (words: string) => {
    await waitFor(() => expect(screen.queryByText('Loading conversation…')).toBeNull());
    fireEvent.click(enterComposerText(words));
  };
  const now = () => store.getState().doc.globals['hero.speed'] ?? 3;
  const press = (name: string) => screen.findByRole('button', { name }).then((button) => fireEvent.click(button));
  return { store, sent, reports, say, now, press, onOpenJob };
}
const did = () => document.querySelector('.build-chat-did')?.textContent;

it('changes the setting at once, says it, and takes it back with one press', async () => {
  const { sent, reports, say, now, press } = openChat({ answers: [faster] });
  await say('a bit faster');
  await waitFor(() => expect(did()).toBe('Speed 3 → 3.5Undo'));
  expect(sent).toMatchObject([{ changes: true, context }]);
  expect(now()).toBe(3.5);
  expect(reports).toEqual([{ changed: [{ control: 'hero.speed', from: 3, to: 3.5 }] }]);
  await press('Undo');
  await waitFor(() => expect(did()).toBe('UndoneMake it a task'));
  expect(now()).toBe(3);
  await press('Make it a task');
  expect(await screen.findByRole('button', { name: /This needs building\. Started: Gate dragon/u })).toBeVisible();
  expect(reports.at(-1)).toEqual({ task: true });
  expect(screen.queryByRole('button', { name: 'Make it a task' })).toBeNull();
});

// A real game has "Fall time at level 1": "level 1 40" reads as one number.
it('keeps a number in the name of a setting apart from its value', async () => {
  const { say } = openChat({ answers: [faster], label: 'Speed at level 1' });
  await say('a bit faster');
  await waitFor(() => expect(did()).toBe('Speed at level 1: 3 → 3.5Undo'));
});

// An answer that is only read, on another page or after a reload, must not move anything.
it('moves nothing by itself in a page that did not send the message', async () => {
  const { now, press, reports } = openChat({ stored: [faster] });
  await waitFor(() => expect(did()).toBe('Not changed yetSpeed 3.5'));
  expect(now()).toBe(3);
  const button = await screen.findByRole('button', { name: 'Speed 3.5' });
  // Two taps are one wish.
  act(() => {
    button.click();
    button.click();
  });
  await waitFor(() => expect(did()).toBe('Speed 3 → 3.5Undo'));
  expect(now()).toBe(3.5);
  expect(reports).toHaveLength(1);
  await press('Undo');
  await waitFor(() => expect(now()).toBe(3));
});

it('leaves a question to a press, whatever the model made of it', async () => {
  const { say, now } = openChat({ answers: [faster] });
  await say('How fast is it?');
  await waitFor(() => expect(did()).toBe('Not changed yetSpeed 3.5'));
  expect(now()).toBe(3);
});

it('says when a later change stands in the way of Undo', async () => {
  const { say, store } = openChat({ answers: [faster] });
  await say('a bit faster');
  await waitFor(() => expect(did()).toContain('Undo'));
  const { doc, submit } = store.getState();
  await act(() =>
    submit(createIntent(doc, [{ op: 'set', control: 'hero.speed', targets: 'global', value: 5 }], 'Speed')),
  );
  expect(did()).toBe('Speed 3 → 3.5Changed since');
});

it('says that a request became a task, and opens it', async () => {
  const { say, onOpenJob } = openChat({ answers: [dragon] });
  await say('add a dragon');
  const line = await screen.findByRole('button', { name: /This needs building\. Started: Gate dragon/u });
  fireEvent.click(line);
  expect(onOpenJob).toHaveBeenCalledWith('j_1');
  expect(did()).toBeUndefined();
});

it('says both where one part changed and the other is work', async () => {
  const { say } = openChat({ answers: [{ ...dragon, ...faster }] });
  await say('faster, and add a dragon');
  await screen.findByRole('button', { name: /This needs building/u });
  expect(did()).toBe('Speed 3 → 3.5Undo');
});

it('offers the task where the answer named no setting there is', async () => {
  const { say } = openChat({ answers: [{ ...faster, change: [] }] });
  await say('more sparkle');
  await waitFor(() => expect(did()).toBe('Not changed yetMake it a task'));
});

// A server that does not know the field would refuse the whole message.
it('tells only a server that changes settings that this page can', async () => {
  const { sent, say } = openChat({ answers: [{}], takes: ['context'] });
  await say('a bit faster');
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).not.toHaveProperty('changes');
});

it('says when the task could not start, and lets the person try again', async () => {
  const { say, press } = openChat({ answers: [{ ...faster, change: [] }], task: { change: [], changed: [] } });
  await say('more sparkle');
  await waitFor(() => expect(did()).toContain('Make it a task'));
  api.mockRejectedValueOnce(new ApiError(503, {}));
  await press('Make it a task');
  expect(await screen.findByText("I couldn't start that change.")).toBeVisible();
  await press('Make it a task');
  await screen.findByRole('button', { name: /This needs building/u });
  expect(screen.queryByText("I couldn't start that change.")).toBeNull();
  expect(did()).toBeUndefined();
});

// A reload in the moment of the change: a line that denied it would offer the same step again.
it('knows on the next page what this device changed but could not report', async () => {
  localStorage.setItem(
    `${UNSAVED_EDITS}owner/changed/turn_1`,
    JSON.stringify([{ control: 'hero.speed', from: 3, to: 3.5 }]),
  );
  const { reports } = openChat({ stored: [faster] });
  await waitFor(() => expect(did()).toContain('Undone'));
  expect(reports).toEqual([{ changed: [{ control: 'hero.speed', from: 3, to: 3.5 }] }]);
  await waitFor(() => expect(localStorage).toHaveLength(0));
});

// "Faster, and add a dragon": the dragon's line alone would let "faster" pass as done.
it('does not hide the part that no setting could do behind the task of the other', async () => {
  const { say } = openChat({ answers: [{ ...dragon, change: [] }] });
  await say('faster, and add a dragon');
  await screen.findByRole('button', { name: /This needs building/u });
  expect(did()).toBe('Not changed yet');
});

// Retry of a message whose answer was there all along must not make its change now.
it('makes no change when a stored answer is sent for again', async () => {
  const waiting = { ...faster, ...dragon, change: faster.change, jobId: null };
  const { press, now, sent } = openChat({ stored: [waiting], answers: [{ ...waiting, jobId: 'j_1' }] });
  await press('Retry message');
  await waitFor(() => expect(sent).toHaveLength(1));
  await screen.findByRole('button', { name: /This needs building/u });
  expect(now()).toBe(3);
});
