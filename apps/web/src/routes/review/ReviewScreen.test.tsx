import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { markSent } from '../../features/commands-inbox/drafts';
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
