import { StrictMode, useContext } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgreedScope, ScopeChoices } from '@ogm/contracts';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import * as attachments from '../build-chat/attachments';
import type { StreamedChatMessage } from '../build-chat/stream';

import { ScopeChat } from './ScopeChat';
import { ScopeSessionContext } from './ScopeSessionContext';
import { scopeTransport } from './transport';
import { WizardScopeSession } from './WizardScopeSession';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: undefined }) }));

const choices: ScopeChoices = {
  genre: 'Adventure',
  vibe: 'Cozy',
  family: 'pixel-town',
  world: 'Sky islands',
  players: 'single',
  pov: 'iso',
};
const scope: AgreedScope = {
  session_id: 's_1',
  revision: 1,
  title: 'Sky islands',
  summary: 'Explore a small island.',
  scope: { included: ['island'], excluded: [] },
  tickets: [{ key: 'game', title: 'Explore', skills: [], dependsOn: [], acceptanceCriteria: ['Play.'] }],
  complexity: 1,
  open_questions: [],
  ideas: [],
};
const creatorMessage = {
  id: 'creator',
  job_id: 'j_1',
  at: '2026-12-20T12:00:01Z',
  actor: 'creator',
  kind: 'text',
  text: 'Make it peaceful.',
} satisfies StreamedChatMessage;
const reply = {
  id: 'agent-reply',
  job_id: 'j_1',
  at: '2026-12-20T12:00:02Z',
  actor: 'agent',
  kind: 'text',
  text: 'A quiet island is a good fit.',
} satisfies StreamedChatMessage;

function stubTransport() {
  let publish!: Parameters<typeof scopeTransport.subscribe>[1];
  let resolvePost!: (message: StreamedChatMessage) => void;
  const create = vi.spyOn(scopeTransport, 'createSession').mockResolvedValue({ sessionId: 's_1', jobId: 'j_1' });
  const abandon = vi.spyOn(scopeTransport, 'abandonSession').mockResolvedValue(undefined);
  const get = vi
    .spyOn(scopeTransport, 'getSession')
    .mockResolvedValue({ sessionId: 's_1', chatJobId: 'j_1', status: 'agreed', scope });
  const post = vi.spyOn(scopeTransport, 'postText').mockReturnValue(
    new Promise((resolve) => {
      resolvePost = resolve;
    }),
  );
  const stop = vi.fn();
  vi.spyOn(scopeTransport, 'subscribe').mockImplementation((jobId, onMessage) => {
    publish = onMessage;
    onMessage(
      {
        ...reply,
        id: `opening-${jobId}`,
        job_id: jobId,
        at: '2026-12-20T12:00:00Z',
        sequence: 1,
        text: `Let's talk through your game (${jobId}).`,
      },
      true,
    );
    return stop;
  });
  return {
    create,
    abandon,
    get,
    post,
    stop,
    respond: () => {
      resolvePost(creatorMessage);
      /* The stream brings the stored message, with its number, before the reply to it. */
      publish({ ...creatorMessage, sequence: 2 }, true);
      publish({ ...reply, sequence: 3 }, true);
    },
  };
}

function Transcript() {
  const session = useContext(ScopeSessionContext)!;
  return (
    <>
      <output aria-label="Transcript">{session.turns.map(({ text }) => text).join(' ')}</output>
      <output aria-label="Plan">{session.scope?.title ?? ''}</output>
      <button onClick={() => void session.send(creatorMessage.text)}>Send</button>
      <button onClick={session.retain}>Retain</button>
    </>
  );
}

function wizard(activeChoices?: ScopeChoices) {
  return (
    <StrictMode>
      <WizardScopeSession choices={activeChoices}>{activeChoices ? <Transcript /> : <p>Logo</p>}</WizardScopeSession>
    </StrictMode>
  );
}

afterEach(() => vi.restoreAllMocks());

it('keeps one draft and the pending turn when returning from an earlier step with the same choices', async () => {
  const transport = stubTransport();
  const view = render(wizard());
  expect(transport.create).not.toHaveBeenCalled();

  view.rerender(wizard(choices));
  await waitFor(() => expect(screen.getByLabelText('Plan')).toHaveTextContent(scope.title));
  expect(transport.create).toHaveBeenCalledExactlyOnceWith('new-draft', choices);
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));

  view.rerender(wizard());
  expect(screen.queryByLabelText('Transcript')).toBeNull();
  expect(transport.abandon).not.toHaveBeenCalled();
  expect(transport.stop).not.toHaveBeenCalled();

  await act(async () => transport.respond());
  view.rerender(wizard({ ...choices }));
  expect(screen.getByLabelText('Transcript')).toHaveTextContent(
    `Let's talk through your game (j_1). ${creatorMessage.text} ${reply.text}`,
  );
  await waitFor(() => expect(screen.getByLabelText('Plan')).toHaveTextContent(scope.title));
  expect(transport.create).toHaveBeenCalledTimes(1);
  expect(transport.post).toHaveBeenCalledExactlyOnceWith('j_1', creatorMessage.text);

  view.unmount();
  expect(transport.abandon).toHaveBeenCalledExactlyOnceWith('new-draft', 's_1');
  expect(transport.stop).toHaveBeenCalledTimes(1);
});

it('starts a new conversation with changed picks, clearing the previous plan immediately', async () => {
  const transport = stubTransport();
  const view = render(wizard(choices));
  await waitFor(() => expect(screen.getByLabelText('Plan')).toHaveTextContent(scope.title));
  const nextChoices = { ...choices, world: 'Forest' };
  let resolveCreate!: (draft: { sessionId: string; jobId: string }) => void;
  transport.create.mockReturnValueOnce(new Promise((resolve) => (resolveCreate = resolve)));
  transport.get.mockResolvedValue({ sessionId: 's_2', chatJobId: 'j_2', status: 'open' });

  view.rerender(wizard());
  expect(transport.create).toHaveBeenCalledTimes(1);
  view.rerender(wizard(nextChoices));
  expect(screen.getByLabelText('Plan')).toBeEmptyDOMElement();
  expect(screen.getByLabelText('Transcript')).toBeEmptyDOMElement();
  expect(transport.abandon).toHaveBeenCalledExactlyOnceWith('new-draft', 's_1');
  await waitFor(() => expect(transport.create).toHaveBeenLastCalledWith('new-draft', nextChoices));

  await act(async () => resolveCreate({ sessionId: 's_2', jobId: 'j_2' }));
  expect(screen.getByLabelText('Transcript')).toHaveTextContent("Let's talk through your game (j_2).");
  expect(screen.getByLabelText('Plan')).toBeEmptyDOMElement();
  expect(transport.create).toHaveBeenCalledTimes(2);
});

it('retains a finished draft when the wizard leaves', async () => {
  const transport = stubTransport();
  const view = render(wizard(choices));
  await waitFor(() => expect(screen.getByLabelText('Plan')).toHaveTextContent(scope.title));
  fireEvent.click(screen.getByRole('button', { name: 'Retain' }));
  view.unmount();
  expect(transport.abandon).not.toHaveBeenCalled();
});

it('keeps Make the plan and another send unavailable after returning while a message attachment uploads', async () => {
  const transport = stubTransport();
  let uploaded!: (attachment: Awaited<ReturnType<typeof attachments.uploadChatAttachment>>) => void;
  const upload = vi.spyOn(attachments, 'uploadChatAttachment').mockReturnValue(
    new Promise((resolve) => {
      uploaded = resolve;
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (talk: boolean) => (
    <StrictMode>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WizardScopeSession choices={talk ? choices : undefined}>
            {talk ? <ScopeChat gameId="new-draft" choices={choices} /> : <p>Logo</p>}
          </WizardScopeSession>
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>
  );
  const view = render(page(true));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Make the plan' })).toBeEnabled());
  const composer = () => view.container.querySelector('aiur-composer') as ComposerElement;
  const file = new File(['reference'], 'reference.txt', { type: 'text/plain' });
  let delivery!: Promise<unknown>;
  act(() => {
    delivery = Promise.resolve(composer().onSend!(creatorMessage.text, [{ name: file.name, file }]));
  });
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  expect(transport.post).not.toHaveBeenCalled();

  view.rerender(page(false));
  view.rerender(page(true));
  try {
    expect(screen.queryByRole('button', { name: 'Make the plan' })).not.toBeInTheDocument();
    await expect(Promise.resolve(composer().onSend!('Second request', []))).rejects.toThrow(
      'Message is not ready to send',
    );
  } finally {
    await act(async () => {
      uploaded({ id: 'attachment-1', kind: 'text', name: file.name, mime: 'text/plain', bytes: file.size });
    });
    await waitFor(() =>
      expect(transport.post).toHaveBeenCalledExactlyOnceWith('j_1', creatorMessage.text, ['attachment-1']),
    );
    await act(async () => {
      transport.respond();
      await delivery;
    });
  }
  await waitFor(() => expect(screen.getByRole('button', { name: 'Make the plan' })).toBeEnabled());
});
