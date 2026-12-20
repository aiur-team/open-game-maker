import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ useScopeSession: vi.fn() }));
vi.mock('./useScopeSession', () => mocks);
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: undefined }) }));

import { AIUR_CONVERSATION_TAG } from '../aiur/embed';
import { ScopeChat } from './ScopeChat';

afterEach(cleanup);

it('keeps the same composer, shows the shared working line and offers a plan only when ready', async () => {
  if (!customElements.get(AIUR_CONVERSATION_TAG)) {
    customElements.define(AIUR_CONVERSATION_TAG, class extends HTMLElement {});
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const chat = () => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ScopeChat
          gameId="new-draft"
          choices={{
            genre: 'Adventure',
            vibe: 'Cozy',
            family: 'smallscaleint',
            world: 'Forest',
            players: 'single',
            pov: 'iso',
          }}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const connecting = {
    status: 'connecting',
    thinking: true,
    turns: [],
    send: vi.fn(),
    addMessage: vi.fn(),
    removeMessage: vi.fn(),
  };
  mocks.useScopeSession.mockReturnValue(connecting);
  const { container, rerender } = render(chat());
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  expect(composer).not.toBeNull();
  expect(screen.getByRole('status')).toHaveClass('ogm-glass-chat-step-live');
  expect(screen.queryByRole('button', { name: 'Make the plan' })).not.toBeInTheDocument();

  const open = {
    ...connecting,
    thinking: false,
    status: 'open',
    sessionId: 'd_1',
    jobId: 'draft:d_1',
    turns: [{ id: 'first', who: 'builder', text: 'What will players do in your adventure?' }],
  };
  mocks.useScopeSession.mockReturnValue(open);
  rerender(chat());
  expect(container.querySelector('aiur-composer')).toBe(composer);
  expect(screen.getByText(open.turns[0]!.text)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Make the plan' })).not.toBeInTheDocument();

  const agreed = { ...open, status: 'agreed', scope: { title: 'Adventure' } };
  mocks.useScopeSession.mockReturnValue(agreed);
  rerender(chat());
  expect(screen.getByRole('button', { name: 'Make the plan' })).toBeEnabled();

  let finishSend!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishSend = resolve;
  });
  connecting.send.mockReturnValue(pending);
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Make the bakery colourful';
  let delivery!: Promise<boolean>;
  act(() => {
    delivery = composer.send();
  });
  await waitFor(() => expect(connecting.send).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Make the plan' })).not.toBeInTheDocument();
  await act(async () => {
    finishSend();
    await delivery;
  });
  expect(screen.getByRole('button', { name: 'Make the plan' })).toBeEnabled();

  mocks.useScopeSession.mockReturnValue({ ...agreed, thinking: true });
  rerender(chat());
  expect(screen.getByText('Thinking…')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Make the plan' })).not.toBeInTheDocument();

  mocks.useScopeSession.mockReturnValue({ ...agreed, frozen: true });
  rerender(chat());
  expect(screen.getByRole('button', { name: 'Make the plan' })).toBeEnabled();
  composer.value = 'One more thing';
  await act(async () => {
    await composer.send();
  });
  expect(connecting.send).toHaveBeenCalledTimes(1);

  connecting.addMessage.mockClear();
  mocks.useScopeSession.mockReturnValue({ ...open, status: 'error', frozen: false });
  rerender(chat());
  composer.value = 'Keep these words for the retry';
  await act(async () => {
    await composer.send();
  });
  expect(connecting.send).toHaveBeenCalledTimes(2);
  expect(connecting.addMessage).not.toHaveBeenCalled();
});
