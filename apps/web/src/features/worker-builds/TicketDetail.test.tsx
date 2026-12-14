import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TicketDetail, type TicketDetailView } from './TicketDetail';
import { rawControls } from '../../test/library-controls';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ api }));
const getEditorScenes = vi.hoisted(() => vi.fn().mockResolvedValue({ scenes: [] }));
vi.mock('../editor/api', () => ({ getEditorScenes }));
afterEach(() => {
  cleanup();
  api.mockReset();
});

const view: TicketDetailView = {
  ticket: '644',
  title: 'Trailer round 2',
  status: 'waiting_on_creator',
  phase: 'playtesting_and_verification',
  running: true,
  activity: 'Capturing the 16:9 cut',
  summary: 'Round 2 trailer is merged and waits on your verdict.',
  issueUrl: 'https://github.com/owner/blobs/issues/644',
  pr: { number: 666, url: 'https://github.com/owner/blobs/pull/666', state: 'merged', ci: 'passed' },
  media: [
    { id: 'a', kind: 'image', blobId: `sha256:${'a'.repeat(64)}`, caption: 'Title card' },
    { id: 'b', kind: 'video', blobId: `sha256:${'b'.repeat(64)}`, caption: '23 s cut' },
    { id: 'c', kind: 'audio', blobId: `sha256:${'c'.repeat(64)}`, caption: null },
  ],
  mediaPending: 0,
  timeline: [
    { at: '2026-11-17T09:00:00Z', kind: 'round_started', label: null, quote: null },
    { at: '2026-11-17T10:00:00Z', kind: 'creator_verdict', label: 'Needs changes', quote: 'trailers should loop' },
  ],
};

function show(onConversation?: () => void) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TicketDetail
          gameId="g 1"
          ticket="644"
          title="Listed title"
          onClose={() => {}}
          onConversation={onConversation}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return screen.getByRole('dialog');
}

describe('ticket detail', () => {
  // Kevin taps a ticket and sees what it is, where it stands, the worker's media and his own verdict (#873).
  it('shows the summary, status, PR, every media kind and the verdict quote', async () => {
    api.mockResolvedValue(view);
    const onConversation = vi.fn();
    const dialog = show(onConversation);
    expect(await within(dialog).findByText(view.summary!)).toBeVisible();
    expect(api).toHaveBeenCalledWith('/games/g%201/tickets/644/detail');
    expect(within(dialog).getByRole('heading', { name: 'Trailer round 2' })).toBeVisible();
    for (const chip of ['Needs review', 'Playtesting and verification', '#666 Merged', 'Checks passed'])
      expect(within(dialog).getByText(chip)).toBeVisible();
    expect(within(dialog).getByText('Capturing the 16:9 cut')).toBeVisible();
    expect(within(dialog).getByRole('img', { name: 'Title card' })).toHaveAttribute(
      'src',
      `/blobs/sha256/${'a'.repeat(64)}`,
    );
    expect(dialog.querySelector('video')).toHaveAttribute('src', `/blobs/sha256/${'b'.repeat(64)}`);
    expect(dialog.querySelector('audio')).toHaveAttribute('src', `/blobs/sha256/${'c'.repeat(64)}`);
    // Newest first, with the creator's words quoted.
    const entries = within(dialog)
      .getAllByRole('listitem')
      .filter((item) => item.querySelector('time'));
    expect(entries.map((item) => item.querySelector('span')?.textContent)).toEqual(['Needs changes', 'Round started']);
    expect(within(dialog).getByText('trailers should loop').tagName).toBe('BLOCKQUOTE');
    expect(within(dialog).getByRole('link', { name: 'Ticket' })).toHaveAttribute('href', view.issueUrl);
    const play = within(dialog).getByRole('link', { name: 'Play' });
    expect(play).toHaveAttribute('href', '/g/g%201');
    expect(play).toHaveClass('ogm-glass-play');
    expect(play).not.toHaveTextContent(/\S/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Conversation' }));
    expect(onConversation).toHaveBeenCalled();
  });

  it('shows its state as library tags and its actions as library orbs', async () => {
    api.mockResolvedValue(view);
    const dialog = show(() => {});
    expect(await within(dialog).findByText('Needs review')).toHaveClass('ogm-glass-tag');
    for (const chip of ['Playtesting and verification', 'Checks passed'])
      expect(within(dialog).getByText(chip)).toHaveClass('ogm-glass-tag');
    for (const name of ['Close', 'Conversation'])
      expect(within(dialog).getByRole('button', { name })).toHaveClass('ogm-glass-orb');
    expect(rawControls(dialog)).toEqual([]);
    // The sheet itself is the library dialog, so a glass token change reaches it (core #2423).
    expect(dialog).toHaveClass('ogm-glass-sheet', 'ogm-dialog');
  });

  // A closed ticket's clip may still be copying when the dialog opens; it must appear without reopening the dialog.
  it('reads a closed ticket again while its media is still copying, then stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const closed = { ...view, running: false, activity: null };
      api
        .mockResolvedValueOnce({ ...closed, media: view.media.slice(0, 1), mediaPending: 2 })
        .mockResolvedValue(closed);
      const dialog = show();
      expect(await within(dialog).findByRole('img', { name: 'Title card' })).toBeVisible();
      expect(dialog.querySelector('video')).toBeNull();
      await vi.advanceTimersByTimeAsync(5_100);
      await waitFor(() => expect(dialog.querySelector('video')).not.toBeNull());
      await vi.advanceTimersByTimeAsync(15_000);
      expect(api).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // The ticket conversation is the other way in (#1212): a scene this ticket's agent pushed opens in the map maker.
  it('links the scenes this ticket pushed to the map maker', async () => {
    api.mockResolvedValue(view);
    getEditorScenes.mockResolvedValueOnce({
      scenes: [
        { id: 'goblin-cave', rev: 3, author: 'agent:644', updatedAt: '2026-11-23T00:00:00Z', agents: { '644': 3 } },
      ],
    });
    const dialog = show();
    expect(await within(dialog).findByRole('link', { name: 'Edit Goblin cave' })).toHaveAttribute(
      'href',
      '/g/g%201?mode=edit&scene=goblin-cave&rev=3',
    );
  });

  it('keeps the listed title and says so when the detail cannot load', async () => {
    api.mockRejectedValue(new Error('api 503'));
    const dialog = show();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not load this ticket.');
    expect(within(dialog).getByRole('heading', { name: 'Listed title' })).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: 'Conversation' })).toBeNull();
  });
});
