import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { queryClient } from '../../app/query';
import type { ApiInit } from '../../lib/api/client';
import { GameConversation } from './GameConversation';
import type { GameConversationTurn } from './game-conversation-turns';
import { ChatLimit } from './ChatLimit';
import { ChatCovered } from './stop-composer-voice';

const api = vi.hoisted(() => vi.fn<(path: string, init?: ApiInit) => Promise<unknown>>());
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api,
}));

const SOON = new Date(Date.now() + 3_600_000).toISOString();
const PAST = '2026-12-10T17:00:00.000Z';
let made = 0;
const turn = (message: string, sentAt: string, over: Partial<GameConversationTurn> = {}): GameConversationTurn => ({
  ...{ seq: (made += 1), id: `turn_${made}`, requestId: `r${made}`, message, sentAt, reply: 'On it.' },
  ...{ repliedAt: sentAt, proposal: null, jobId: null, admissionError: null, stopJobId: null, attachments: [] },
  ...over,
});
const refused = (admissionResetsAt?: string) =>
  turn('Warmer torches', '2026-12-10T12:00:00.000Z', { admissionError: 'energy_limit_reached', admissionResetsAt });
const question = (sentAt: string) => turn('When can you start?', sentAt);

/** Opens the chat with this in it, each message on a page of its own, as a long history comes. */
async function open(turns: GameConversationTurn[], task?: string) {
  api.mockReset().mockImplementation(async (path) => {
    const after = Number(new URL(path, 'http://ogm').searchParams.get('after') ?? turns.length);
    return { messages: turns.slice(after, after + 1), nextAfter: Math.min(after + 1, turns.length) };
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <GameConversation gameId="g_1" branchId="main" viewerId="creator" title="Forest" taskJobId={task} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('Loading conversation…')).toBeNull());
  await act(async () => {});
  return view;
}
const sheet = () => screen.queryByRole('dialog', { name: 'Out of Minerals' });
const box = () => document.querySelector<ComposerElement>('aiur-composer')!.value;

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
});
afterEach(cleanup);

// #5031: the chat said one line, and the request was gone.
it('says when agents start again, once, and leaves the box alone until then', async () => {
  const turns = [question(PAST), refused(SOON)];
  await open(turns);
  expect(sheet()).toHaveTextContent('“Warmer torches” is saved');
  expect(box()).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Edit by hand' }));
  expect(sheet()).toBeNull();
  cleanup();
  await open(turns);
  expect(sheet()).toBeNull();
});

it('has the request in the box again once agents start, also after a question in between', async () => {
  const turns = [refused(PAST), question('2026-12-10T13:00:00.000Z')];
  await open(turns);
  expect(sheet()).toBeNull();
  expect(box()).toBe('Warmer torches');
  /* Somebody cleared it. The chat comes and goes, and it stays cleared. */
  cleanup();
  await open(turns);
  expect(box()).toBe('');
});

it.each([
  ['something was said since agents start again', () => [refused(PAST), question('2026-12-10T18:00:00.000Z')]],
  ['it was started, here or elsewhere', () => [refused(PAST), turn('Warmer torches', PAST, { jobId: 'j_1' })]],
  ['the server does not say when', () => [refused()]],
  ['another limit refused it', () => [{ ...refused(PAST), admissionError: 'allowance_exceeded' }]],
])('puts nothing in the box where %s', async (_name, turns) => {
  await open(turns());
  expect(box()).toBe('');
  expect(sheet()).toBeNull();
});

it('stays out of a task’s chat', async () => {
  await open([refused(SOON)], 'j_1');
  expect(sheet()).toBeNull();
});

/** The sheet and the box by themselves, with a box that holds this. */
function part(
  turns: GameConversationTurn[],
  over: { attachments?: unknown[]; isSending?: boolean; covered?: boolean },
) {
  const box = { value: '', attachments: over.attachments ?? [] } as unknown as ComposerElement;
  const show = (isSending = false) => (
    <QueryClientProvider client={queryClient}>
      <ChatCovered value={over.covered ?? false}>
        <ChatLimit gameId="g_1" turns={turns} isLoaded box={{ current: box }} isSending={isSending} />
      </ChatCovered>
    </QueryClientProvider>
  );
  const view = render(show(over.isSending));
  return { box, sent: () => view.rerender(show()) };
}

it('leaves a picture that waits in the box alone', () => {
  const picture = { name: 'a.png' };
  const { box } = part([refused(PAST)], { attachments: [picture] });
  expect(box).toMatchObject({ value: '', attachments: [picture] });
});

it('waits for a message on its way, which empties the box once more', () => {
  const { box, sent } = part([refused(PAST)], { isSending: true });
  expect(box.value).toBe('');
  sent();
  expect(box.value).toBe('Warmer torches');
});

it('quotes only the words, and not over a screen that covers the chat', () => {
  const withAsset = { ...refused(SOON), message: 'Asset IDs: ["t1:ssi/pine@1.0"]\n\nMore of these' };
  part([withAsset], { covered: true });
  expect(sheet()).toBeNull();
  cleanup();
  part([withAsset], {});
  expect(sheet()).toHaveTextContent('“More of these” is saved');
});
