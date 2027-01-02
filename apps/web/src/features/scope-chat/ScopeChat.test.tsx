import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoStandingSoundControl } from '../build-chat/expect-no-sound-control';
import { MemoryRouter } from 'react-router';
import type { AgreedScope, MemberAllowanceExceeded } from '@ogm/contracts';

const mocks = vi.hoisted(() => ({
  admit: vi.fn(),
  api: vi.fn(),
  scopeSession: vi.fn(),
  session: vi.fn(),
}));

vi.mock('./admit', async () => {
  const actual = await vi.importActual<typeof import('./admit')>('./admit');
  return { ...actual, admitNewGame: mocks.admit };
});
vi.mock('./useScopeSession', () => ({ useScopeSession: mocks.scopeSession }));
vi.mock('../../lib/api/client', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api/client')>('../../lib/api/client');
  return { ...actual, api: mocks.api };
});
vi.mock('../../lib/api/session', () => ({ useSession: mocks.session }));

import { AIUR_CONVERSATION_TAG } from '../aiur/embed';
import type { AiurComposer as AiurComposerElement } from '@aiur/conversation';
import { AllowanceStatus, ScopeChat } from './ScopeChat';
import { Dictation } from '@ogm/voice-client';

const scope: AgreedScope = {
  session_id: 's_1',
  revision: 1,
  title: 'Moonlit Bakery',
  summary: 'Deliver bread at night.',
  scope: { included: ['one village'], excluded: [] },
  tickets: [
    {
      key: 'game',
      title: 'Build it',
      skills: [],
      dependsOn: [],
      acceptanceCriteria: ['One delivery is playable.'],
    },
  ],
  complexity: 2,
  open_questions: [],
  ideas: [],
};

const refusal: MemberAllowanceExceeded = {
  error: 'allowance_exceeded',
  remainingUnits: 1.2,
  resetsAt: '2026-11-02T07:00:00.000Z',
  offers: ['queue', 'ask_admin'],
};

beforeEach(() => {
  mocks.admit.mockReset();
  mocks.api.mockReset();
  mocks.session.mockReturnValue({ data: undefined });
  mocks.scopeSession.mockReturnValue({
    sessionId: 's_1',
    jobId: undefined,
    scope,
    turns: [],
    status: 'agreed',
    error: '',
    send: vi.fn(),
    addMessage: vi.fn(),
    retain: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ScopeChat offers', () => {
  it('offers the sign-in step when the scope session needs fresh proof', () => {
    mocks.scopeSession.mockReturnValue({ status: 'reauthenticate', error: '', turns: [] });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <ScopeChat
            gameId="new-draft"
            choices={{
              genre: 'Adventure',
              vibe: 'Cozy',
              family: 'smallscaleint',
              world: 'Sky islands',
              players: 'single',
              pov: 'iso',
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeVisible();
  });
  it('submits the plan only once when activated twice before React rerenders', async () => {
    const retain = vi.fn();
    mocks.scopeSession.mockReturnValue({
      sessionId: 's_1',
      jobId: undefined,
      scope,
      turns: [],
      status: 'agreed',
      send: vi.fn(),
      addMessage: vi.fn(),
      retain,
      refresh: vi.fn().mockResolvedValue(undefined),
    });
    const onFinish = vi.fn(({ retainDraft }: { retainDraft(): void }) => {
      retainDraft();
      return new Promise<{ kind: 'accepted'; jobId: string }>((resolve) =>
        setTimeout(() => resolve({ kind: 'accepted', jobId: 'j_1' }), 20),
      );
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ScopeChat
            gameId="new-draft"
            choices={{
              genre: 'Adventure',
              vibe: 'Cozy',
              family: 'smallscaleint',
              world: 'Sky islands',
              players: 'single',
              pov: 'iso',
            }}
            onFinish={onFinish}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const finish = screen.getByRole('button', { name: 'Make the plan' });
    expect(finish).toHaveClass('ogm-glass-button', 'ogm-tone-create', 'ogm-block');
    act(() => {
      fireEvent.click(finish);
      fireEvent.click(finish);
    });

    await waitFor(() => expect(onFinish).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(retain).toHaveBeenCalledTimes(1));
  });

  it('leaves a failed plan eligible for draft cleanup when the creator leaves', async () => {
    const retain = vi.fn();
    mocks.scopeSession.mockReturnValue({
      sessionId: 's_1',
      jobId: undefined,
      scope,
      turns: [],
      status: 'agreed',
      send: vi.fn(),
      addMessage: vi.fn(),
      retain,
      refresh: vi.fn().mockResolvedValue(undefined),
    });
    const onFinish = vi.fn().mockRejectedValue(new Error('game provisioning failed'));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ScopeChat
            gameId="new-draft"
            choices={{
              genre: 'Adventure',
              vibe: 'Cozy',
              family: 'smallscaleint',
              world: 'Sky islands',
              players: 'single',
              pov: 'iso',
            }}
            onFinish={onFinish}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Make the plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The build could not be started. Try again.');
    view.unmount();

    expect(retain).not.toHaveBeenCalled();
  });

  it('keeps one voice-token probe across parent rerenders', async () => {
    mocks.session.mockReturnValue({ data: { user: { id: 'u_1' } } });
    mocks.scopeSession.mockReturnValue({
      sessionId: 's_1',
      jobId: 'j_1',
      scope,
      turns: [],
      status: 'agreed',
      error: '',
      send: vi.fn(),
      addMessage: vi.fn(),
    });
    mocks.api.mockResolvedValue({
      token: 'voice-token',
      url: 'wss://voice.example.test',
      expires_at: '2026-11-02T07:01:00.000Z',
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(chat(queryClient));

    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(1));
    rerender(chat(queryClient));
    await act(async () => Promise.resolve());

    expect(mocks.api).toHaveBeenCalledTimes(1);
  });

  it('queues the same scope for the allowance reset', async () => {
    mocks.admit
      .mockResolvedValueOnce({ kind: 'refused', ...refusal })
      .mockResolvedValueOnce({ kind: 'accepted', jobId: 'j_1' });
    renderChat();

    fireEvent.click(screen.getByRole('button', { name: 'Make the plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Queue for the reset' }));

    await waitFor(() => expect(mocks.admit).toHaveBeenCalledTimes(2));
    expect(mocks.admit.mock.calls[0]![0]).toMatchObject({ attempt: 1, start: 'now' });
    expect(mocks.admit.mock.calls[1]![0]).toMatchObject({ attempt: 2, start: 'at_reset' });
  });

  it('polls allowance status before enabling an admin retry', async () => {
    mocks.admit.mockResolvedValue({ kind: 'refused', ...refusal });
    mocks.api.mockResolvedValue({
      units: 4,
      remainingPercent: 80,
      unitLabel: 'credits',
      resetsAt: refusal.resetsAt,
      freeSlots: { new_game: 1, edit: 0 },
      queued: [],
    });
    renderChat();

    fireEvent.click(screen.getByRole('button', { name: 'Make the plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask an admin' }));

    expect(await screen.findByText(/remain/)).toBeVisible();
    expect(mocks.api).toHaveBeenCalledWith('/budget/status');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Make the plan' })).toBeDisabled();
  });

  it('shows the refusal options again when an admin retry is refused', async () => {
    mocks.admit.mockResolvedValue({ kind: 'refused', ...refusal });
    mocks.api.mockResolvedValue({
      units: refusal.remainingUnits,
      remainingPercent: 50,
      unitLabel: 'credits',
      resetsAt: refusal.resetsAt,
      freeSlots: { new_game: 0, edit: 0 },
      queued: [],
    });
    renderChat();

    fireEvent.click(screen.getByRole('button', { name: 'Make the plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask an admin' }));
    await screen.findByText(/remain/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('The build still exceeds the available allowance.')).toHaveAttribute(
      'role',
      'alert',
    );
    expect(screen.getByRole('button', { name: 'Ask an admin' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('moves to the limit sheet if an admin retry hits an energy limit', async () => {
    mocks.admit
      .mockResolvedValueOnce({ kind: 'refused', ...refusal })
      .mockResolvedValueOnce({ kind: 'refused', ...refusal, error: 'energy_limit_reached', window: 'week' });
    mocks.api.mockResolvedValue({
      units: refusal.remainingUnits,
      remainingPercent: 50,
      unitLabel: 'credits',
      resetsAt: refusal.resetsAt,
      freeSlots: { new_game: 0, edit: 0 },
      queued: [],
    });
    renderChat();

    fireEvent.click(screen.getByRole('button', { name: 'Make the plan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask an admin' }));
    await screen.findByText(/remain/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('dialog', { name: 'Out of Minerals' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Allowance status' })).not.toBeInTheDocument();
    expect(screen.queryByText('The build still exceeds the available allowance.')).not.toBeInTheDocument();
  });

  // New Game creation hands its job-backed conversation to aiur's element; the admission controls stay OGM's (#478, A2).
  it('hands the job-backed scope conversation to aiur’s element when installed', () => {
    if (!customElements.get(AIUR_CONVERSATION_TAG)) {
      customElements.define(AIUR_CONVERSATION_TAG, class extends HTMLElement {});
    }
    mocks.scopeSession.mockReturnValue({
      sessionId: 's_1',
      jobId: 'j_1',
      scope,
      turns: [],
      status: 'agreed',
      error: '',
      send: vi.fn(),
      addMessage: vi.fn(),
    });

    renderChat();

    const element = document.querySelector(AIUR_CONVERSATION_TAG);
    expect(element).not.toBeNull();
    expect(element).toHaveProperty('scope.conversation', '/api/v1/jobs/j_1/chat/messages');
    expect(element).toHaveProperty('scope.tickets', []);
    expect(screen.getByRole('button', { name: 'Make the plan' })).toBeVisible();
  });

  it('sends scope chat text through the aiur composer to the scope session', async () => {
    const getElement = vi
      .spyOn(customElements, 'get')
      .mockImplementation((name) =>
        name === AIUR_CONVERSATION_TAG ? undefined : CustomElementRegistry.prototype.get.call(customElements, name),
      );
    const send = vi.fn().mockResolvedValue(undefined);
    mocks.scopeSession.mockReturnValue({
      sessionId: 's_1',
      jobId: 'j_1',
      scope,
      turns: [],
      status: 'agreed',
      error: '',
      send,
      addMessage: vi.fn(),
    });

    const { container } = renderChat();
    const composer = container.querySelector('aiur-composer') as AiurComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    expect(composer.shadowRoot?.querySelector('textarea')).toHaveAttribute('placeholder', 'Type or talk');
    composer.value = 'Add a moonlit market';
    await composer.send();

    expect(send).toHaveBeenCalledWith('Add a moonlit market', undefined);
    getElement.mockRestore();
  });

  it('answers a linked choice through the draft command route and keeps it retryable after a failure', async () => {
    vi.spyOn(customElements, 'get').mockImplementation((name) =>
      name === AIUR_CONVERSATION_TAG ? undefined : CustomElementRegistry.prototype.get.call(customElements, name),
    );
    const jobId = 'draft:d_1';
    const question = 'Is the fighting real-time or turn-based?';
    const openSession = {
      sessionId: 'd_1',
      jobId,
      turns: [
        { id: 'm_1', who: 'you', text: 'Fight goblins at night.' },
        {
          id: 'm_2',
          who: 'builder',
          text: question,
          quickReply: {
            jobId,
            command: {
              decision_id: 'd_2',
              version: 2,
              question,
              options: [
                { id: 'real-time', label: 'Real-time' },
                { id: 'turn-based', label: 'Turn-based' },
              ],
              status: 'open',
            },
          },
        },
      ],
      status: 'open',
      send: vi.fn(),
      confirmQuickReply: vi.fn(),
    };
    mocks.scopeSession.mockReturnValue(openSession);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container, rerender } = render(chat(queryClient, 'new-draft'));
    expect(screen.getByText(question)).toBeVisible();
    expect(container.querySelector('aiur-composer')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn-based' })).not.toBeInTheDocument();

    mocks.scopeSession.mockReturnValue({
      ...openSession,
      turns: openSession.turns.map((turn) =>
        turn.quickReply
          ? { ...turn, quickReply: { ...turn.quickReply, command: { ...turn.quickReply.command, decision_id: '' } } }
          : turn,
      ),
    });
    rerender(chat(queryClient, 'new-draft', true));
    expect(screen.queryByRole('button', { name: 'Turn-based' })).not.toBeInTheDocument();

    const log = screen.getByRole('log');
    Object.defineProperty(log, 'scrollHeight', { value: 500 });
    mocks.api.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
    mocks.scopeSession.mockReturnValue(openSession);
    rerender(chat(queryClient, 'new-draft', true));
    expect(log.scrollTop).toBe(500);

    expect(screen.getByText('Fight goblins at night.').closest('.ogm-glass-message')).toHaveClass('ogm-message-self');
    const group = screen.getByRole('group', { name: question });
    const option = screen.getByRole('button', { name: 'Turn-based' });
    expect(group).toContainElement(option);
    fireEvent.click(option);
    expect(await screen.findByRole('alert')).toHaveTextContent('Your answer could not be sent.');
    expect(option).toBeEnabled();

    fireEvent.click(option);
    await waitFor(() => expect(openSession.confirmQuickReply).toHaveBeenCalledWith(jobId, 'm_2', 'turn-based'));
    mocks.scopeSession.mockReturnValue({
      ...openSession,
      turns: openSession.turns.map((turn) =>
        turn.quickReply
          ? {
              ...turn,
              quickReply: {
                ...turn.quickReply,
                command: { ...turn.quickReply.command, status: 'answered', option_id: 'turn-based' },
              },
            }
          : turn,
      ),
    });
    rerender(chat(queryClient, 'new-draft', true));
    expect(await screen.findByText('Turn-based', { selector: '.ogm-message-self' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Turn-based' })).not.toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledWith('/jobs/draft%3Ad_1/commands/m_2/answer', {
      method: 'POST',
      json: { option_id: 'turn-based', expected_version: 2 },
      reauthenticate: false,
    });
  });

  // Kevin never saw an input while the builder was connecting (2026-12-10). The bar is there from the first moment.
  it('shows the message bar before the builder has joined', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    mocks.scopeSession.mockReturnValue({
      sessionId: undefined,
      jobId: undefined,
      scope: undefined,
      turns: [],
      status: 'connecting',
      error: '',
      send,
      addMessage: vi.fn(),
    });

    const { container } = renderChat();
    const composer = container.querySelector('.talk-chat aiur-composer') as AiurComposerElement;
    expect(composer).not.toBeNull();
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    composer.value = 'A bakery on floating islands';
    await composer.send();
    expect(send).toHaveBeenCalledWith('A bakery on floating islands', undefined);
  });

  it('keeps an unsent message when the builder joins', async () => {
    vi.spyOn(customElements, 'get').mockImplementation((name) =>
      name === AIUR_CONVERSATION_TAG ? undefined : CustomElementRegistry.prototype.get.call(customElements, name),
    );
    const send = vi.fn().mockResolvedValue(undefined);
    const connecting = {
      sessionId: undefined,
      jobId: undefined,
      scope: undefined,
      turns: [],
      status: 'connecting',
      error: '',
      send,
      addMessage: vi.fn(),
    };
    mocks.scopeSession.mockReturnValue(connecting);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container, rerender } = render(chat(queryClient, 'new-draft'));
    const composer = container.querySelector('aiur-composer') as AiurComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    composer.value = 'A bakery on floating islands';

    mocks.scopeSession.mockReturnValue({ ...connecting, sessionId: 's_1', jobId: 'j_1', status: 'open' });
    rerender(chat(queryClient, 'new-draft'));
    const joinedComposer = container.querySelector('aiur-composer') as AiurComposerElement;
    await waitFor(() => expect(joinedComposer.onSend).toBeTypeOf('function'));
    expect(joinedComposer.value).toBe('A bakery on floating islands');
    await joinedComposer.send();
    expect(send).toHaveBeenCalledWith('A bakery on floating islands', undefined);
  });

  // Kevin on his iPhone (2026-12-10): "remove the mute button, it just says connecting and there is no mic button".
  // The draft waits on aiur; dictation does not, so the mic is there and dictates before the builder joins.
  it('shows the mic and no read-aloud toggle on New Game before the builder has joined', async () => {
    vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
    mocks.session.mockReturnValue({ data: { user: { id: 'u_1' } } });
    mocks.scopeSession.mockReturnValue({
      sessionId: undefined,
      jobId: undefined,
      scope: undefined,
      turns: [],
      status: 'connecting',
      error: '',
      send: vi.fn(),
      addMessage: vi.fn(),
    });

    const { container } = renderChat('new-draft');
    const composer = container.querySelector('.talk-chat aiur-composer') as AiurComposerElement;
    await waitFor(() =>
      expect(composer.shadowRoot?.querySelector<HTMLButtonElement>('[part="mic"]')?.hidden).toBe(false),
    );
    expectNoStandingSoundControl();
    // Switching to two-way voice before the builder joins says so instead of hiding the switch.
    const voice = composer.adapters.voice;
    expect(voice).toBeDefined();
    await expect(voice!.start({ onEnd: () => {}, initialText: '' })).rejects.toMatchObject({ code: 'starting' });
  });

  it('renders New Game while the session has no user yet', () => {
    mocks.session.mockReturnValue({ data: {} });
    mocks.scopeSession.mockReturnValue({
      sessionId: undefined,
      jobId: undefined,
      scope: undefined,
      turns: [],
      status: 'connecting',
      error: '',
      send: vi.fn(),
      addMessage: vi.fn(),
    });

    const { container } = renderChat('new-draft');
    expect(container.querySelector('.talk-chat aiur-composer')).not.toBeNull();
  });

  // A failure must never take the conversation away (Kevin 2026-12-09: "The builder lost the conversation").
  it('keeps the conversation on screen beside the error and its retry', () => {
    const tryAgain = vi.fn();
    mocks.scopeSession.mockReturnValue({
      sessionId: 's_1',
      jobId: undefined,
      scope: undefined,
      turns: [{ id: 'm_1', who: 'you', text: 'keep it small' }],
      status: 'error',
      error: 'The builder lost the conversation. Try again.',
      send: vi.fn(),
      addMessage: vi.fn(),
      tryAgain,
    });

    const { container } = renderChat();
    expect(screen.getByText('keep it small')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('The builder lost the conversation.');
    expect(container.querySelector('.talk-chat aiur-composer')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(tryAgain).toHaveBeenCalledOnce();
  });

  it('says a used-up limit without a Try again that cannot help', () => {
    mocks.scopeSession.mockReturnValue({
      sessionId: undefined,
      jobId: undefined,
      scope: undefined,
      turns: [],
      status: 'limited',
      error: 'Today’s allowance is used up. The limit resets 2 Jan 2027, 08:00.',
      send: vi.fn(),
      addMessage: vi.fn(),
      tryAgain: vi.fn(),
    });

    renderChat();
    expect(screen.getByRole('alert')).toHaveTextContent('Today’s allowance is used up. The limit resets');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

function renderChat(gameId = 'g_1') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(chat(queryClient, gameId));
}

function chat(queryClient: QueryClient, gameId = 'g_1', canAnswerCommands = false) {
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ScopeChat
          gameId={gameId}
          canAnswerCommands={canAnswerCommands}
          choices={{
            genre: 'Adventure',
            vibe: 'Cozy',
            family: 'smallscaleint',
            world: 'Sky islands',
            players: 'single',
            pov: 'iso',
          }}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('AllowanceStatus library surfaces (core 2423)', () => {
  it('draws the allowance as a glass pane with a glass Try again button', () => {
    const onTry = vi.fn();
    render(<AllowanceStatus disabled={false} onTry={onTry} />);
    const region = screen.getByRole('region', { name: 'Allowance status' });
    expect(region).toHaveClass('ogm-glass-pane', 'scope-allowance');
    const tryAgain = screen.getByRole('button', { name: 'Try again' });
    expect(tryAgain).toHaveClass('ogm-glass-button');
    expect(tryAgain).toBeDisabled();
  });

  it('allows a retry when a changed allowance may round to the same units', () => {
    const onTry = vi.fn();
    render(
      <AllowanceStatus
        budget={{
          units: refusal.remainingUnits,
          label: 'credits',
          unitLabel: 'credits',
          remainingPercent: 50,
          resetsAt: refusal.resetsAt,
          freeSlots: { new_game: 0, edit: 0 },
          queued: [],
        }}
        fallback={{ kind: 'refused', ...refusal, offers: ['queue', 'ask_admin'] }}
        disabled={false}
        onTry={onTry}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onTry).toHaveBeenCalledOnce();
  });
});
