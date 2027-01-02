import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MemberJob } from '@ogm/contracts';
import { createElement, useContext } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';

import { buildChatJob } from '../../features/build-chat/test-fixtures';
import { ComposerAway } from '../../features/build-chat/stop-composer-voice';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { api } from '../../lib/api/client';
import { EditChange } from './EditChange';
import { EditWorkspace, GameEditWorkspace } from './EditWorkspace';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'kit' }, session: { id: 's1' } } }),
}));
vi.mock('../../lib/api/client', async (original) => ({ ...(await original<object>()), api: vi.fn() }));

vi.mock('./EditConversation', async () => {
  const { ConversationReviews } = await import('../../features/worker-builds/ConversationReviews');
  const { ReviewLayoutContext, useTicketReviewLayout } =
    await import('../../features/worker-builds/TicketReviewLayout');
  /* The task's window in the chat, as far as its request goes. */
  function Task() {
    const layout = useTicketReviewLayout('chat', () => {});
    return (
      <ReviewLayoutContext value={layout}>
        <p>Opened chat</p>
        <div ref={layout.setDock} />
        <ConversationReviews gameId="game" ticket="57" creatorId="kit" />
      </ReviewLayoutContext>
    );
  }
  return {
    EditConversation: function Stub() {
      const { chatOpen, closeChat } = usePanelNavigation();
      const away = useContext(ComposerAway);
      return chatOpen ? (
        <>
          <button type="button" onClick={closeChat}>
            Back
          </button>
          <Task />
        </>
      ) : (
        <>
          {createElement('aiur-composer', {
            ref: (bar: object | null) => void (bar && Object.assign(bar, { value: barDraft, attachments: [] })),
          })}
          <textarea aria-label="Message bar" />
          <p>{away ? 'Bar away' : 'Bar in place'}</p>
        </>
      );
    },
  };
});

const open = { id: 'r2', round: 2, ticket: '57', question: 'Wider bend near the camp', verdict: null, media: [] };
let rounds: object[];
let past: object[];
let eta: number | null;
let barDraft = '';
const sent = vi.fn();
beforeEach(() => {
  [rounds, past, eta, barDraft] = [[], [], 95, ''];
  sent.mockClear();
  vi.mocked(api).mockImplementation((path: string, options?: { json?: unknown }) => {
    const answer = (value: unknown) => Promise.resolve(value) as Promise<never>;
    if (path.endsWith('/answer')) {
      sent(options?.json);
      [rounds, past] = [[], [{ ...open, verdict: 'needs_work' }]];
      return answer({});
    }
    if (path.includes('historyTicket')) return answer({ rounds: past });
    if (path.includes('review-rounds?')) return answer({ rounds });
    if (path.endsWith('/workflow'))
      return answer({ workflow: { title: '', stages: [{ kind: 'work', status: 'running' }], etaSeconds: eta } });
    if (path.endsWith('/timeline')) return answer({ timeline: [] });
    return answer({ commands: [], previews: [], reviews: [], status: 'sent', promotion: null });
  });
});

const show = (job: Partial<MemberJob> = {}, chat?: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <EditWorkspace
          shell
          game={<div />}
          chat={<button type="button">Message bar</button>}
          chatDisabledReason={chat}
          change={
            <EditChange
              gameId="game"
              job={buildChatJob({ progressPercent: 40, ...job })}
              folded={{ current: false }}
              onReviewOpen={() => {}}
            />
          }
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const card = () => screen.queryByRole('region', { name: 'Your change' });

it('shows how far the work is over the message bar, in the words of the board', async () => {
  show();
  expect(await screen.findByText('About 2 min')).toBeVisible();
  expect(card()).toHaveTextContent('WorkingAdd the moonlit doorBuilding the previewAbout 2 min');
  expect(screen.getByRole('progressbar', { name: 'Preview progress' })).toHaveAttribute('aria-valuenow', '40');
});

it('leaves out a time and a percent nobody knows', async () => {
  eta = null;
  show({ progressPercent: undefined });
  await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith('/workflow'))).toBe(true));
  expect(card()).toHaveTextContent(/^WorkingAdd the moonlit doorBuilding the preview$/);
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it.each(['queued_ogm', 'paused', 'failed'] as const)('does not call a job that is %s working', (stage) => {
  show({ stage, stageText: 'Waiting' });
  expect(card()).toBeNull();
});

it('gives the place to the open request, sends its answer and shows the work on it', async () => {
  rounds = [open];
  show();
  expect(await screen.findByText('Round 2')).toBeVisible();
  expect(card()).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Review note' }), { target: { value: 'Wider still' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send review' }));
  await waitFor(() => expect(sent).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'needs_work' })));
  expect(await screen.findByText('Reworking the preview')).toBeVisible();
  expect(screen.queryByText('Round 2')).toBeNull();
});

it('is a stop of the shoulder buttons while there is something to press', async () => {
  show();
  const zone = () => document.querySelector<HTMLElement>('[data-focus-zone="editor-change"]');
  await screen.findByText('About 2 min');
  expect(zone()).toBeNull();
  cleanup();
  rounds = [open];
  show();
  await screen.findByText('Round 2');
  act(() => zone()!.focus());
  expect(screen.getByRole('button', { name: 'Collapse review' })).toHaveFocus();
});

const workspace = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <GameEditWorkspace
          editing
          shell
          game={<div />}
          conversation={{
            gameId: 'game',
            branchId: 'main',
            title: 'Game',
            onAdmitted: () => {},
            reading: 'inline',
            job: buildChatJob(),
          }}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const place = () => document.querySelector('.editor-change');
const note = () => screen.findByRole('textbox', { name: 'Review note' });
const openChat = async () => {
  fireEvent.click(screen.getByRole('textbox', { name: 'Message bar' }));
  expect(await screen.findByText('Opened chat')).toBeVisible();
};

/* Kevin 2026-12-20: "let's hide the very bottom message bar … it would collapse the review … see the standard chat
   message bar at the bottom … open it back up again". */
it('has the message bar’s place while it is open, and gives it back when it folds', async () => {
  rounds = [open];
  workspace();
  fireEvent.click(await screen.findByRole('button', { name: 'Collapse review' }));
  expect(place()).not.toHaveAttribute('data-open');
  expect(screen.getByText('Bar in place')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open review' }));
  expect(place()).toHaveAttribute('data-open');
  /* So that a call or dictation in the bar ends. */
  expect(screen.getByText('Bar away')).toBeVisible();
});

it('waits folded while the message bar is in use', async () => {
  [rounds, barDraft] = [[open], 'Half a message'];
  workspace();
  expect(await screen.findByRole('button', { name: 'Open review' })).toBeVisible();
  expect(screen.getByText('Bar in place')).toBeVisible();
});

it('stays folded after the chat was open', async () => {
  rounds = [open];
  workspace();
  fireEvent.click(await screen.findByRole('button', { name: 'Collapse review' }));
  await openChat();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(await screen.findByRole('button', { name: 'Open review' })).toBeVisible();
});

it('carries a half-made review into the chat that opens over it', async () => {
  rounds = [open];
  workspace();
  fireEvent.change(await note(), { target: { value: 'Wider still' } });
  await openChat();
  expect(place()).toBeNull();
  expect(await note()).toHaveValue('Wider still');
});

it('is not there where the agent cannot be asked', () => {
  show({}, 'Read only');
  expect(card()).toBeNull();
});
