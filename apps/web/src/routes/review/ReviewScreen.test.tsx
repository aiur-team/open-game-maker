import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameCommand, VoiceTarget } from '@ogm/contracts';
import { Dictation } from '@ogm/voice-client';

import { answerCommand } from '../../features/commands-inbox/commands';
import { markSent, resetReviewDrafts } from '../../features/commands-inbox/drafts';
import { api } from '../../lib/api/client';
import { ShortReviewScreen } from './ReviewScreen';

const command: GameCommand = {
  job_id: 'j_1',
  ticket: '57',
  title: 'Pick a hero',
  command_id: 'cp_1',
  decision_id: 'd_1',
  version: 1,
  question: 'Which hero look?',
  pick: 'many',
  options: [
    { id: 'knight', label: 'Knight', media: { url: 'https://media.example.test/k.png', width: 8, height: 8 } },
    { id: 'theme', label: 'Theme', media: { url: 'https://media.example.test/t.png', width: 8, height: 8 } },
  ],
  blocking: false,
  opened_at: '2026-11-08T10:00:00.000Z',
  review_number: 1,
};

const state = { commands: [command] as GameCommand[], isFetching: false };
const voice = {
  mounts: 0,
  unmounts: 0,
  targets: [] as unknown[],
  availability: 'available' as 'checking' | 'available' | 'unavailable',
};

vi.mock('../play/api', () => ({
  usePlayLink: () => ({ data: { id: 'g_1', slug: 'blobs' }, isError: false }),
  playLinkDenial: () => 'missing',
}));
vi.mock('../../features/commands-inbox/commands', () => ({
  answerCommand: vi.fn(),
  gameCommandsQueryKey: (gameId: string) => ['game-commands', gameId],
  useGameCommands: () => ({ commands: state.commands, isPending: false, isFetching: state.isFetching }),
}));
vi.mock('../../features/build-chat/jobs', () => ({
  useMyJobs: () => ({
    jobs: [{ id: 'j_1', gameId: 'g_1', aiurIssueNumber: 57, creatorId: 'u_1' }],
  }),
}));
// The voice call itself is covered in decision-voice.test.tsx; here it only reports a live call and whether it was
// ever unmounted, which is what hangs a real call up.
vi.mock('../../features/commands-inbox/decision-voice', () => ({
  useDucking: () => undefined,
  useDecisionVoice: ({ target, onLive }: { target: unknown; onLive(live: boolean): void }) => {
    useEffect(() => {
      voice.mounts += 1;
      voice.targets.push(target);
      if (voice.availability === 'available') onLive(true);
      return () => {
        voice.unmounts += 1;
      };
    }, []);
    return {
      target,
      available: voice.availability === 'available',
      checkingAvailability: voice.availability === 'checking',
      live: voice.availability === 'available',
      end: vi.fn(),
    };
  },
  DecisionVoiceControl: ({ controller }: { controller: { available: boolean } }) =>
    controller.available ? <button aria-label="End voice" type="button" /> : null,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'u_1' } } }) }));
vi.mock('../../features/build-chat/AiurComposer', () => ({
  AiurComposer: ({ voiceTarget }: { voiceTarget?: VoiceTarget }) =>
    voiceTarget?.kind === 'ticket' ? <button type="button">Talk about this ticket</button> : null,
}));
vi.mock('../../features/worker-builds/ConversationReviews', () => ({ ConversationReviews: () => null }));
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: vi.fn(async () => ({ drafts: [], messages: [], workerUnavailable: false })),
}));
// The scene links are covered in CommandReviewCard.test.tsx; here they only name the game and ticket they read.
vi.mock('../../features/worker-builds/TicketScenes', () => ({
  TicketScenes: ({ gameId, ticket }: { gameId: string; ticket: string }) => (
    <nav aria-label={`Scenes of ${gameId} ticket ${ticket}`} />
  ),
}));
vi.mock('../../features/commands-inbox/ReviewDeck', () => ({
  ReviewDeck: ({ onAnswered, voice: control }: { onAnswered(choice: string): void; voice: React.ReactNode }) => (
    <>
      <div>{control}</div>
      <button onClick={() => onAnswered('Picked Knight, Theme')} type="button">
        Choose
      </button>
    </>
  ),
}));

afterEach(() => {
  cleanup();
  resetReviewDrafts();
  vi.mocked(api).mockClear();
  state.commands = [command];
  state.isFetching = false;
  voice.mounts = 0;
  voice.unmounts = 0;
  voice.targets = [];
  voice.availability = 'available';
});

function screenRoute() {
  return (
    <MemoryRouter initialEntries={['/blobs/review/1']}>
      <Routes>
        <Route path="/:slug/review/:number" element={<ShortReviewScreen />} />
        <Route path="/:slug/review" element={<h1>Review list</h1>} />
      </Routes>
    </MemoryRouter>
  );
}

function renderScreen() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(screenRoute(), { wrapper });
}

describe('the decision screen with voice', () => {
  // Kevin (#597): the voice agent is briefed on this decision, so the call names it.
  // The review page is a way into the map maker (#1212): the scenes this decision's ticket pushed open from here.
  it("offers the scenes the decision's ticket pushed", () => {
    renderScreen();
    expect(screen.getByRole('navigation', { name: 'Scenes of g_1 ticket 57' })).toBeInTheDocument();
  });

  it('opens voice about this decision', () => {
    renderScreen();
    expect(voice.targets).toEqual([expect.objectContaining({ job_id: 'j_1', ticket: '57', command_id: 'd_1' })]);
  });

  it('offers ticket voice only after the focused call is found unavailable', async () => {
    state.commands = [{ ...command, pick: 'one' }];
    voice.availability = 'checking';
    const view = renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Open conversation' }));
    expect(screen.queryByRole('button', { name: 'Talk about this ticket' })).toBeNull();

    voice.availability = 'unavailable';
    view.rerender(screenRoute());
    expect(await screen.findByRole('button', { name: 'Talk about this ticket' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'End voice' })).toBeNull();
  });

  it('unlocks picture choices when the draft request stops responding', async () => {
    vi.useFakeTimers();
    try {
      state.commands = [{ ...command, pick: 'one' }];
      vi.mocked(api).mockImplementationOnce(() => new Promise(() => {}));
      renderScreen();

      const choice = screen.getByRole('button', { name: 'B, Theme' });
      expect(choice).toBeDisabled();

      await act(async () => vi.advanceTimersByTimeAsync(10_001));
      expect(choice).toBeEnabled();
      fireEvent.click(choice);
      expect(screen.getByRole('button', { name: 'Send B' })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores a saved picture draft without writing it back until edited', async () => {
    state.commands = [{ ...command, pick: 'one' }];
    const deck = { picture: 'theme', note: 'Keep the blue tones.', reReview: true, cards: [] };
    vi.mocked(api).mockResolvedValueOnce({ drafts: [{ key: 'cp_1:1', deck }] });
    renderScreen();

    const note = await screen.findByDisplayValue(deck.note);
    expect(screen.getByRole('button', { name: 'B, Theme' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('checkbox', { name: 'Re-review' })).toBeChecked();
    expect(vi.mocked(api).mock.calls.filter(([, options]) => options?.method === 'PUT')).toEqual([]);

    fireEvent.change(note, { target: { value: 'Keep the lighter blue tones.' } });
    await waitFor(() =>
      expect(vi.mocked(api).mock.calls.filter(([, options]) => options?.method === 'PUT')).toEqual([
        [
          '/games/g_1/review-drafts/cp_1%3A1',
          { method: 'PUT', json: { deck: { ...deck, note: 'Keep the lighter blue tones.' } } },
        ],
      ]),
    );
  });

  it('can send a picture review when dictation never finishes', async () => {
    const supported = vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
    const start = vi.spyOn(Dictation.prototype, 'pressStart').mockImplementation(() => {});
    const stop = vi.spyOn(Dictation.prototype, 'pressEnd').mockImplementation(() => {});
    const cancel = vi.spyOn(Dictation.prototype, 'cancel').mockImplementation(() => {});
    try {
      state.commands = [{ ...command, pick: 'one' }];
      renderScreen();
      const choice = screen.getByRole('button', { name: 'B, Theme' });
      await waitFor(() => expect(choice).toBeEnabled());
      fireEvent.click(choice);

      vi.useFakeTimers();
      fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
      fireEvent.click(screen.getByRole('button', { name: 'Stop dictation' }));
      expect(stop).toHaveBeenCalledOnce();
      expect(screen.getByRole('button', { name: 'Send B' })).toBeDisabled();

      await act(async () => vi.advanceTimersByTimeAsync(10_000));

      expect(cancel).toHaveBeenCalledOnce();
      expect(screen.getByRole('alert')).toHaveTextContent('Dictation did not finish.');
      expect(screen.getByRole('button', { name: 'Dictate' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Send B' })).toBeEnabled();
    } finally {
      vi.useRealTimers();
      supported.mockRestore();
      start.mockRestore();
      stop.mockRestore();
      cancel.mockRestore();
    }
  });

  it('can close a picture review while sending is pending', async () => {
    state.commands = [{ ...command, pick: 'one' }];
    vi.mocked(answerCommand).mockImplementationOnce(() => new Promise(() => {}));
    renderScreen();

    const choice = screen.getByRole('button', { name: 'B, Theme' });
    await waitFor(() => expect(choice).toBeEnabled());
    fireEvent.click(choice);
    fireEvent.click(screen.getByRole('button', { name: 'Send B' }));
    expect(await screen.findByRole('button', { name: 'Sending…' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('heading', { name: 'Review list' })).toBeVisible();
  });

  // A spoken choice is saved by the agent; the screen sees the decision leave the open list. It must say Saved without
  // hanging up the call the creator is still in.
  it('shows Saved after a spoken choice and keeps the call', () => {
    const view = renderScreen();
    state.commands = [];
    view.rerender(
      <MemoryRouter initialEntries={['/blobs/review/1']}>
        <Routes>
          <Route path="/:slug/review/:number" element={<ShortReviewScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    expect(voice.unmounts).toBe(0);

    // The next spoken turn refetches the Commands; Saved holds and the call stays up.
    state.isFetching = true;
    view.rerender(
      <MemoryRouter initialEntries={['/blobs/review/1']}>
        <Routes>
          <Route path="/:slug/review/:number" element={<ShortReviewScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    expect(voice.unmounts).toBe(0);

    // Change reopens the same decision even though it is no longer in the open list.
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Change' })));
    expect(screen.getByRole('heading', { name: 'Pick a hero' })).toBeVisible();
    expect(voice.unmounts).toBe(0);
  });

  it('shows Saved after a clicked answer', () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    expect(screen.getByText('Knight, Theme', { selector: '.ogm-status-done' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Change' })).toBeVisible();
    // Both are UI library controls: the X an orb, Change a glass button.
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-orb');
    expect(screen.getByRole('button', { name: 'Change' })).toHaveClass('ogm-glass-button');
  });

  // An answer sent earlier stays sent in the device's drafts. Changing it must open the deck again, not leave the
  // creator on Saved with no way to correct it.
  it('changes an answer sent on an earlier visit', () => {
    markSent(command);
    renderScreen();
    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Change' })));
    expect(screen.getByRole('heading', { name: 'Pick a hero' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Choose' })).toBeVisible();
    // Leaving before a new answer goes out keeps the question answered.
    cleanup();
    renderScreen();
    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
  });

  // A registered game's own Command has no job to tell, and its aiur cannot take a changed answer.
  it('offers no Change for a Command with no job', () => {
    state.commands = [{ ...command, job_id: null }];
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });
});
