import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import { ICONS } from '../../icons';
import { EditPlayBar, EditWorkspace, GameEditWorkspace } from './EditWorkspace';

/* The real conversation streams from the API; the test plays its messages in directly. */
let emitMessages: ((messages: StreamedChatMessage[]) => void) | undefined;
vi.mock('./EditConversation', () => ({
  EditConversation: ({ onMessages }: { onMessages?(jobId: string, messages: StreamedChatMessage[]): void }) => {
    emitMessages = (messages) => onMessages?.('job', messages);
    return null;
  },
}));

afterEach(() => vi.restoreAllMocks());

it('keeps the game visible while optional editor tools open', () => {
  const { rerender } = render(<EditWorkspace game={<div>Game</div>} chat={<div>Chat</div>} />);
  expect(screen.getByText('Game')).toBeVisible();
  expect(screen.queryByLabelText('Game editor')).toBeNull();

  rerender(<EditWorkspace game={<div>Game</div>} chat={<div>Chat</div>} editor={<button>Paint</button>} />);
  const editor = screen.getByLabelText('Game editor');
  const pencil = new DOMParser().parseFromString(ICONS.edit!, 'text/html').querySelector('svg');
  expect(editor.querySelector('svg')?.outerHTML).toBe(pencil?.outerHTML);
  expect(screen.getByText('Paint')).not.toBeVisible();
  fireEvent.click(editor);
  expect(screen.getByText('Paint')).toBeVisible();
  expect(screen.getByText('Game')).toBeVisible();
});

// Kevin (#1295): the chat hides behind a bottom-right bubble, closed by default, so the game gets the whole page.
it('starts with the chat closed behind its bubble and toggles it with the same button', () => {
  render(<EditWorkspace game={<div>Game</div>} chat={<div>Chat</div>} />);
  const bubble = screen.getByRole('button', { name: 'Chat' });
  expect(bubble).toHaveAttribute('aria-expanded', 'false');
  expect(bubble).not.toHaveTextContent(/\w/);
  // Kevin (#2954 r3): the bubble and its close X use the clear orb of the top bar, never green.
  expect(bubble).toHaveClass('ogm-tone-glass');
  expect(screen.getByText('Chat', { selector: 'div' })).not.toBeVisible();

  fireEvent.click(bubble);
  expect(bubble).toHaveAttribute('aria-expanded', 'true');
  expect(bubble).toHaveClass('ogm-tone-glass');
  expect(screen.getByText('Chat', { selector: 'div' })).toBeVisible();

  fireEvent.click(bubble);
  expect(screen.getByText('Chat', { selector: 'div' })).not.toBeVisible();
});

it('closes the chat on a swipe down its handle, not on a short drag', () => {
  const { container } = render(<EditWorkspace game={<div />} chat={<div>Chat</div>} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  const handle = container.querySelector('.edit-workspace-chat-handle')!;
  fireEvent.pointerDown(handle, { clientY: 300 });
  fireEvent.pointerUp(handle, { clientY: 320 });
  expect(screen.getByText('Chat')).toBeVisible();
  fireEvent.pointerDown(handle, { clientY: 300 });
  fireEvent.pointerUp(handle, { clientY: 380 });
  expect(screen.getByText('Chat')).not.toBeVisible();
});

it('keeps the conversation mounted while closed, so a draft survives', () => {
  render(<EditWorkspace game={<div />} chat={<textarea aria-label="Message" />} />);
  const bubble = screen.getByRole('button', { name: 'Chat' });
  fireEvent.click(bubble);
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Make the goblins faster' } });
  fireEvent.click(bubble);
  fireEvent.click(bubble);
  expect(screen.getByLabelText('Message')).toHaveValue('Make the goblins faster');
});

it('marks the bubble unread when the agent replies while the chat is closed, and clears it on open', () => {
  const { rerender } = render(<EditWorkspace game={<div />} chat={<div />} lastReply={0} />);
  rerender(<EditWorkspace game={<div />} chat={<div />} lastReply={1000} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chat, new reply' }));
  /* A reply while the creator reads it is already seen. */
  rerender(<EditWorkspace game={<div />} chat={<div />} lastReply={2000} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument();
  rerender(<EditWorkspace game={<div />} chat={<div />} lastReply={3000} />);
  expect(screen.getByRole('button', { name: 'Chat, new reply' })).toBeInTheDocument();
});

it('shows no chat bubble while playing', () => {
  render(<EditWorkspace game={<div />} chat={<div />} editing={false} />);
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
});

// The host draws touch buttons over the bottom-right of the game; the bubble must not cover them.
const rect = (top: number, right: number, height: number, width = 50) =>
  ({ top, bottom: top + height, right, left: right - width, width, height, x: right - width, y: top }) as DOMRect;

it('lifts the bubble above the touch controls in its column', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('edit-workspace-game')) return rect(0, 390, 844, 390);
    if (this.classList.contains('edit-workspace-chat-bubble')) return rect(844 - 66, 390 - 16, 50);
    if (this.dataset.action === 'jump') return rect(844 - 24 - 64, 390 - 24, 64, 64);
    if (this.dataset.action === 'use') return rect(844 - 24 - 76 - 54, 390 - 34, 44, 44);
    if (this.dataset.stick === 'move') return rect(400, 124, 100, 100);
    return rect(0, 0, 0, 0);
  });
  const { container, rerender } = render(<EditWorkspace game={<div />} chat={<div />} />);
  const workspace = container.querySelector<HTMLElement>('.edit-workspace')!;
  expect(workspace.style.getPropertyValue('--edit-chat-rise')).toBe('0px');

  rerender(
    <EditWorkspace
      game={
        <div>
          <div data-stick="move" />
          <button data-action="jump" />
          <button data-action="use" />
        </div>
      }
      chat={<div />}
    />,
  );
  await act(async () => {});
  /* The highest button in the bubble's column ends 154px up; the stick on the left doesn't count. */
  expect(workspace.style.getPropertyValue('--edit-chat-rise')).toBe('154px');
});

it('measures the column where the bubble really sits, so a notch inset that moves it inward still clears controls', () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('edit-workspace-game')) return rect(0, 844, 390, 844);
    /* A 60px right inset moves the bubble inward, over the second column of buttons. */
    if (this.classList.contains('edit-workspace-chat-bubble')) return rect(390 - 66, 844 - 76, 50);
    /* First column, bottom row; second column, second row (overlay.ts pitch 76, small-button inset 10). */
    if (this.dataset.action === 'jump') return rect(390 - 24 - 64, 844 - 24, 64, 64);
    if (this.dataset.action === 'use') return rect(390 - 110 - 44, 844 - 110, 44, 44);
    return rect(0, 0, 0, 0);
  });
  const { container } = render(
    <EditWorkspace
      game={
        <div>
          <button data-action="jump" />
          <button data-action="use" />
        </div>
      }
      chat={<div />}
    />,
  );
  /* The second-column button 154px up is under the inset bubble, so the bubble clears it, not just the 88px corner. */
  expect(container.querySelector<HTMLElement>('.edit-workspace')!.style.getPropertyValue('--edit-chat-rise')).toBe(
    '154px',
  );
});

it('rises above the map maker library sheet too, and again when the sheet opens taller', async () => {
  let sheetHeight = 170;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('edit-workspace-game')) return rect(0, 844, 390, 844);
    if (this.classList.contains('edit-workspace-chat-bubble')) return rect(390 - 66, 844 - 16, 50);
    if (this.dataset.bubbleClear) return rect(390 - sheetHeight, 844, sheetHeight, 844);
    return rect(0, 0, 0, 0);
  });
  const { container, rerender } = render(
    <EditWorkspace game={<section data-bubble-clear="closed" />} chat={<div />} />,
  );
  const workspace = container.querySelector<HTMLElement>('.edit-workspace')!;
  expect(workspace.style.getPropertyValue('--edit-chat-rise')).toBe('170px');

  /* Opening the sheet changes only its attribute; the bubble must follow it up. */
  sheetHeight = 300;
  rerender(<EditWorkspace game={<section data-bubble-clear="open" />} chat={<div />} />);
  await act(async () => {});
  expect(workspace.style.getPropertyValue('--edit-chat-rise')).toBe('300px');
});

it("ignores changes inside the library sheet, so scrolling its grid never forces the page's layout", async () => {
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => rect(0, 0, 0, 0));
  const { container } = render(
    <EditWorkspace
      game={
        <section data-bubble-clear="open">
          <div className="grid" />
        </section>
      }
      chat={<div />}
    />,
  );
  await act(async () => {});
  spy.mockClear();
  container.querySelector('.grid')!.append(document.createElement('button'));
  await act(async () => {});
  expect(spy).not.toHaveBeenCalled();

  container.querySelector('section')!.setAttribute('data-bubble-clear', 'closed');
  await act(async () => {});
  expect(spy).toHaveBeenCalled();
});

// Kevin (#1295): the badge means a new agent reply, so the job's replayed history and the creator's own lines never set it.
it('counts only agent replies from after the page opened, and not a replay after returning from play', () => {
  const now = Date.now();
  const message = (id: string, actor: 'agent' | 'creator', at: number) =>
    ({ id, job_id: 'job', actor, kind: 'text', text: id, at: new Date(at).toISOString() }) as StreamedChatMessage;
  const conversation = {} as ComponentProps<typeof GameEditWorkspace>['conversation'];
  const { rerender } = render(<GameEditWorkspace game={<div />} conversation={conversation} editing />);
  const older = message('a', 'agent', now - 60_000);
  act(() => emitMessages!([older, message('b', 'creator', now + 1_000)]));
  expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument();

  const reply = message('c', 'agent', now + 2_000);
  act(() => emitMessages!([older, reply]));
  fireEvent.click(screen.getByRole('button', { name: 'Chat, new reply' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));

  /* Play mode unmounts the conversation; back in edit it replays from empty. */
  rerender(<GameEditWorkspace game={<div />} conversation={conversation} editing={false} />);
  rerender(<GameEditWorkspace game={<div />} conversation={conversation} editing />);
  act(() => emitMessages!([]));
  act(() => emitMessages!([older, reply]));
  expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument();
});

it('opens chat and the map chooser from the panel navigation', () => {
  const map = vi.fn();
  function Rail() {
    const navigation = usePanelNavigation();
    return (
      <>
        <button onClick={navigation.chat}>Panel chat</button>
        <button onClick={navigation.openChat}>Open asset draft</button>
        <button onClick={navigation.map}>Panel map</button>
        <output>{navigation.chatDisabledReason}</output>
      </>
    );
  }
  const workspace = (chatDisabledReason?: string) => (
    <EditWorkspace
      game={<div>Game</div>}
      chat={<div>Conversation</div>}
      editor={<Rail />}
      panelChat
      chatDisabledReason={chatDisabledReason}
      onPanelMap={map}
    />
  );
  const { rerender } = render(workspace());
  // Board EditorUiLibrary.dc.html: the panel editor has no pencil orb.
  expect(screen.getByLabelText('Game editor')).not.toBeVisible();
  fireEvent.click(screen.getByText('Panel chat'));
  expect(screen.getByText('Conversation')).toBeVisible();
  fireEvent.click(screen.getByText('Open asset draft'));
  expect(screen.getByText('Conversation')).toBeVisible();
  fireEvent.click(screen.getByText('Panel map'));
  expect(map).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Panel chat'));
  rerender(workspace('Agent edits are only available on the main version.'));
  expect(screen.getByRole('status')).toHaveTextContent('Agent edits are only available on the main version.');
  fireEvent.click(screen.getByText('Open asset draft'));
  expect(screen.getByText('Conversation')).not.toBeVisible();
  rerender(workspace());
  /* Closed, the panel editor keeps only the conversation's composer on the page. */
  expect(document.getElementById('edit-chat')).toHaveClass('library-composer');
});

// Board EditorUiLibrary.dc.html line 84 (#3329): the closed panel chat leaves its "Ask for a change" composer showing.
it('keeps the panel editor composer on the page and opens the chat once the creator sends', () => {
  const conversation = {} as ComponentProps<typeof GameEditWorkspace>['conversation'];
  render(<GameEditWorkspace game={<div />} conversation={conversation} editing panelChat />);
  const chat = document.getElementById('edit-chat')!;
  expect(chat).toBeVisible();
  expect(chat).toHaveClass('library-composer');
  const sent = {
    ...{ id: 's', job_id: 'job', actor: 'creator', kind: 'text', text: 'Make the goblins faster' },
    at: new Date(Date.now() + 1_000).toISOString(),
  } as StreamedChatMessage;
  act(() => emitMessages!([sent]));
  expect(chat).toBeVisible();
  expect(chat).not.toHaveClass('library-composer');
});

it('closes a filed-ticket chat from its own Back, not the bubble', () => {
  function Rail() {
    const navigation = usePanelNavigation();
    return <button onClick={navigation.openChat}>Open panel chat</button>;
  }
  function TicketChat() {
    const navigation = usePanelNavigation();
    return <button onClick={navigation.closeChat}>Back</button>;
  }
  render(<EditWorkspace game={<div />} chat={<TicketChat />} editor={<Rail />} panelChat ticketChat />);
  fireEvent.click(screen.getByLabelText('Game editor'));
  fireEvent.click(screen.getByRole('button', { name: 'Open panel chat' }));
  // PR 3149 board: the open ticket chat's header carries Back; no bubble or X floats over it.
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
  expect(document.getElementById('edit-chat')).toHaveClass('ticket-chat');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  /* Closed, the panel editor keeps only the composer, without the ticket chat's look. */
  expect(document.getElementById('edit-chat')).toHaveClass('library-composer');
  expect(document.getElementById('edit-chat')).not.toHaveClass('ticket-chat');
});

// Core #2423: the chat bubble is a library orb; unread shows as the orb's badge.
it('draws the chat bubble as a library orb', () => {
  const { rerender } = render(<EditWorkspace game={<div />} chat={<div />} lastReply={0} />);
  const bubble = screen.getByRole('button', { name: 'Chat' });
  expect(bubble).toHaveClass('ogm-glass-orb', 'edit-workspace-chat-bubble');
  expect(bubble.querySelector('.ogm-glass-badge')).toBeNull();
  rerender(<EditWorkspace game={<div />} chat={<div />} lastReply={1000} />);
  expect(screen.getByRole('button', { name: 'Chat, new reply' }).querySelector('.ogm-glass-badge')).not.toBeNull();
});

// #2521: Play and Edit toggle the same running game; Edit is not repeated while editing.
it('toggles between Play and Edit without repeating Edit', () => {
  const play = vi.fn();
  const edit = vi.fn();
  const { rerender } = render(
    <EditPlayBar disabled={false} playing={false} onPlay={play} onEdit={edit} saved="Saved" />,
  );
  const group = screen.getByRole('group', { name: 'Mode' });
  expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(edit).not.toHaveBeenCalled();
  expect(play).toHaveBeenCalledOnce();
  rerender(<EditPlayBar disabled={false} playing onPlay={play} onEdit={edit} saved="Saved" />);
  expect(screen.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(play).toHaveBeenCalledOnce();
  expect(edit).toHaveBeenCalledOnce();
  expect(group).toBeInTheDocument();
});

// Board EditorUiLibrary.dc.html: the panel editor's bar puts Back (Games) first, then the toggle and the game's name.
it('leads the panel editor bar with Back to the games', () => {
  const back = vi.fn();
  const { container, rerender } = render(
    <EditPlayBar disabled={false} playing={false} onPlay={vi.fn()} onEdit={vi.fn()} saved="Saved" />,
  );
  expect(screen.queryByRole('button', { name: 'Games' })).toBeNull();
  rerender(
    <EditPlayBar
      disabled={false}
      playing={false}
      onPlay={vi.fn()}
      onEdit={vi.fn()}
      saved="Saved"
      onBack={back}
      title="Goblin Cellar"
    />,
  );
  const bar = container.querySelector('.editor-play-zone.editor-top')!;
  expect(
    [...bar.querySelectorAll(':scope > :not(#studio-editor-history)')].map(
      (child) => child.getAttribute('aria-label') ?? child.textContent,
    ),
  ).toEqual(['Games', 'Mode', 'Goblin Cellar']);
  fireEvent.click(screen.getByRole('button', { name: 'Games' }));
  expect(back).toHaveBeenCalledOnce();
});
