import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { CommandsInbox } from './CommandsInbox';
import { commandFixture } from './fixtures';
import { inboxFixture, renderInbox } from './commands-inbox-test-fixture';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_1' }, session: { id: 's_1' } } }),
}));

describe('CommandsInbox', () => {
  it('reports initial command loading only once', async () => {
    const onInitialSettled = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CommandsInbox gameId="g_1" onOpenJob={vi.fn()} onInitialSettled={onInitialSettled} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onInitialSettled).toHaveBeenCalledOnce());
    view.rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CommandsInbox gameId="g_1" onOpenJob={vi.fn()} onInitialSettled={onInitialSettled} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(onInitialSettled).toHaveBeenCalledOnce();
    view.rerender(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CommandsInbox
            gameId="g_1"
            onOpenJob={vi.fn()}
            onInitialSettled={onInitialSettled}
            initialSelectionKey="reopened"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onInitialSettled).toHaveBeenCalledTimes(2));
  });
  it('clears a prior note and another-round toggle when the same decision gets a new version', async () => {
    const review = commandFixture({
      options: [
        { id: 'approved', label: 'Looks right' },
        { id: 'needs_work', label: 'Needs changes' },
      ],
    });
    inboxFixture.commands = [review];
    const { client } = renderInbox();
    fireEvent.change(await screen.findByLabelText('Note (optional)'), { target: { value: 'First note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask for another round' }));
    const next = { commands: [{ ...review, version: review.version + 1 }] };
    act(() => client.setQueryData(['game-commands', 'g_1', 'u_1', 's_1'], next));
    await waitFor(() => expect(screen.getByLabelText('Note (optional)')).toHaveValue(''));
    expect(screen.getByRole('button', { name: 'Ask for another round' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('shows nothing when the game has no open Commands', async () => {
    inboxFixture.commands = [];
    renderInbox();

    await waitFor(() => expect(inboxFixture.calls.some((call) => call.url.endsWith('/commands'))).toBe(true));
    expect(screen.queryByRole('list', { name: 'Requests' })).not.toBeInTheDocument();
  });

  it('opens the job conversation for a Command', async () => {
    const { onOpenJob } = renderInbox();

    const open = await screen.findByRole('button', { name: 'Open Build the moon gate' });
    expect(open).toHaveClass('ogm-glass-orb');
    expect(open.closest('.commands-inbox-item')).toHaveClass('ogm-glass-pane');
    expect(open.closest('li')).toHaveClass('commands-inbox-entry');
    fireEvent.click(open);

    expect(onOpenJob).toHaveBeenCalledWith('j_1');
  });

  // A Command whose every option is a sample is a review: the inbox shows it as a row that opens its deck on the review
  // screen (the short link when the game has a slug and the Command a number), not a deck squeezed into the spotlight.
  it('shows a review Command as a row linking to its deck', async () => {
    const image = { url: 'https://media.example.test/a.png', width: 320, height: 320 };
    const review = commandFixture({
      title: 'Pick the gate',
      review_number: 4,
      options: [
        { id: 'a', label: 'Arch', media: image },
        { id: 'b', label: 'Door', media: image },
      ],
    });
    inboxFixture.commands = [review];
    const view = renderInbox(vi.fn(), 'moon');

    const row = await screen.findByRole('link', { name: 'Pick the gate, open' });
    expect(row).toHaveAttribute('href', '/moon/review/4');
    expect(screen.queryByRole('region', { name: /^Review / })).not.toBeInTheDocument();
    view.unmount();

    // Without a slug the row falls back to the legacy link, which heals itself to the short form.
    renderInbox();
    expect(await screen.findByRole('link', { name: 'Pick the gate, open' })).toHaveAttribute(
      'href',
      '/game/g_1/review/m_3',
    );
  });
});
