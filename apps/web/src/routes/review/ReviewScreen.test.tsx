import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { markSent } from '../../features/commands-inbox/drafts';
import { rememberScopedAnswer } from '../../features/worker-builds/useAnsweredReviews';
import { command, state, voice, renderScreen, screenRoute } from './ReviewScreen.test.fixture';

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

  // A spoken choice is saved by the agent; the screen sees the decision leave the open list. It must say Saved without
  // hanging up the call the creator is still in.
  it('shows Saved after a spoken choice and keeps the call', () => {
    const view = renderScreen();
    state.commands = [];
    view.rerender(screenRoute());

    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    expect(voice.unmounts).toBe(0);

    // The next spoken turn refetches the Commands; Saved holds and the call stays up.
    state.isFetching = true;
    view.rerender(screenRoute());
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

describe('the header of a question', () => {
  it('has close, its title and the chat, and its place only beside other questions', () => {
    renderScreen();
    const head = screen.getByRole('button', { name: 'Show in chat' }).closest('.review-screen-head')!;
    expect(within(head as HTMLElement).getByRole('button', { name: 'Close' })).toBeVisible();
    expect(within(head as HTMLElement).getByRole('heading', { level: 1 })).toBeVisible();
    expect(head).not.toHaveTextContent(/\d of \d/);
  });
});

describe('the chat opened from the decision screen', () => {
  const creatorCommand = { ...command, game_id: 'g_1', game_title: 'Blobs' };
  afterEach(() => sessionStorage.clear());
  async function openChat() {
    voice.availability = 'unavailable';
    const view = renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Show in chat' }));
    const chat = await screen.findByRole('dialog', { name: 'Pick a hero' });
    return {
      chat,
      close: () => fireEvent.click(within(chat).getByRole('button', { name: 'Back' })),
      leaveTheOpenList() {
        state.commands = [];
        view.rerender(screenRoute());
      },
    };
  }

  // The creator may still be reading the thread or writing there when the answer lands.
  it('stays open after the decision is answered in it, then the screen says Saved', async () => {
    const { chat, close, leaveTheOpenList } = await openChat();
    act(() =>
      rememberScopedAnswer('u_1', undefined, creatorCommand, {
        likes: ['theme'],
        dislikes: [],
        choice: 'Picked Theme',
      }),
    );
    leaveTheOpenList();
    expect(chat).toBeInTheDocument();
    close();
    expect(screen.getByRole('heading', { name: 'Saved' })).toBeVisible();
    expect(screen.getByText('Theme', { selector: '.ogm-status-done' })).toBeVisible();
  });

  it('goes back to the change being made when nothing was answered in the chat', async () => {
    rememberScopedAnswer('u_1', undefined, creatorCommand, { likes: ['theme'], dislikes: [], choice: 'Picked Theme' });
    markSent(command);
    voice.availability = 'unavailable';
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await new Promise((resolve) => setTimeout(resolve, 2));
    fireEvent.click(screen.getByRole('button', { name: 'Show in chat' }));
    const chat = await screen.findByRole('dialog', { name: 'Pick a hero' });
    fireEvent.click(within(chat).getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Choose' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Saved' })).toBeNull();
  });

  it('does not call a decision saved that was only withdrawn', async () => {
    const { chat, close, leaveTheOpenList } = await openChat();
    leaveTheOpenList();
    expect(chat).toBeInTheDocument();
    close();
    expect(screen.queryByRole('heading', { name: 'Saved' })).toBeNull();
    expect(screen.getByText('Nothing to review here.')).toBeVisible();
  });
});

// "Skip" on picture questions led to the next one; the arrows do that on every question now.
it('leads to the other questions without an answer', () => {
  state.commands = [
    command,
    { ...command, command_id: 'cp_2', decision_id: 'd_2', title: 'Pick a sky', review_number: 2 },
  ];
  renderScreen();
  expect(screen.getByText('1 of 2')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Next question' }));
  expect(screen.getByRole('heading', { name: 'Pick a sky' })).toBeVisible();
  expect(screen.getByText('2 of 2')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Previous question' }));
  expect(screen.getByRole('heading', { name: 'Pick a hero' })).toBeVisible();
});
