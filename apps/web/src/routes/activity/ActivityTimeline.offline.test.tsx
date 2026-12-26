import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ActivityTimeline } from './ActivityTimeline';

afterEach(() => onlineManager.setOnline(true));

// #3764: offline, a read waits without loading or failing, so the Timeline called an unread plan empty.
it("does not say nothing is scheduled before it has read the game's build orders", () => {
  onlineManager.setOnline(false);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ActivityTimeline
        games={[{ id: 'game', title: 'Game' }]}
        creatorId="owner"
        entries={[]}
        media={new Map()}
        openTicket={vi.fn()}
      />
    </QueryClientProvider>,
  );

  expect(screen.getByRole('status')).toHaveTextContent('Loading build order…');
  expect(screen.queryByText('Nothing scheduled.')).not.toBeInTheDocument();
});
