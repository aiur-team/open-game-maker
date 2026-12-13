import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { createElement, type ComponentProps } from 'react';
import { GlassOrb } from '../../components/glass';
import type { StreamedChatMessage } from '../../features/build-chat/stream';
import { EditorAssetStrip } from '../../features/editor/library/EditorAssetStrip';
import { usePanelNavigation } from '../../features/editor/panel-navigation';
import type { ConversationView } from './EditConversation';
import { EditorSaveStatus, EditWorkspace, GameEditWorkspace } from './EditWorkspace';

function renderChat({ open, unread, onOpen, onClose, threadId }: ConversationView) {
  return (
    <>
      {open ? (
        <GlassOrb
          aria-label="Minimise"
          aria-controls={threadId}
          data-edit-chat-toggle=""
          aria-expanded
          onClick={onClose}
        />
      ) : (
        <GlassOrb
          aria-label={unread ? 'Chat, new reply' : 'Chat'}
          aria-controls={threadId}
          data-edit-chat-toggle=""
          aria-expanded={false}
          badge={unread ? '' : undefined}
          onClick={onOpen}
        />
      )}
      <div id={threadId} hidden={!open}>
        Conversation
      </div>
      <textarea aria-label="Ask for a change" />
    </>
  );
}

const renderStrip = (visible: boolean) => (visible ? <div>Assets</div> : null);

/* The real conversation streams from the API; the test plays its messages in directly. */
let emitMessages: ((messages: StreamedChatMessage[]) => void) | undefined;
vi.mock('./EditConversation', () => ({
  EditConversation: ({
    onMessages,
    view,
  }: {
    onMessages?(jobId: string, messages: StreamedChatMessage[]): void;
    view: ConversationView;
  }) => {
    emitMessages = (messages) => onMessages?.('job', messages);
    return renderChat(view);
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the rail visible with or without an optional open editor panel', () => {
  const props = {
    game: <div>Game</div>,
    chat: renderChat,
    toolRail: <div role="toolbar" aria-label="Tools" />,
  };
  const { rerender } = render(<EditWorkspace {...props} />);
  const tools = screen.getByRole('toolbar', { name: 'Tools' });
  expect(screen.getByText('Game')).toBeVisible();
  expect(tools).toBeVisible();

  rerender(<EditWorkspace {...props} editor={<button>Paint</button>} />);
  expect(screen.getByText('Paint')).not.toBeVisible();
  rerender(<EditWorkspace {...props} editor={<button>Paint</button>} editorOpen />);
  expect(screen.getByText('Paint')).toBeVisible();
  expect(screen.getByRole('toolbar')).toBe(tools);
  expect(screen.getByText('Game')).toBeVisible();
  rerender(<EditWorkspace {...props} editing={false} />);
  expect(screen.queryByRole('toolbar')).toBeNull();
});

it('keeps the composer visible and preserves the same draft across opening and minimising chat', () => {
  render(<EditWorkspace game={<div>Game</div>} chat={renderChat} />);
  const composer = screen.getByRole('textbox', { name: 'Ask for a change' });
  expect(composer).toBeVisible();
  expect(screen.getByText('Conversation')).not.toBeVisible();

  fireEvent.change(composer, { target: { value: 'Make the goblins faster' } });
  const orb = screen.getByRole('button', { name: 'Chat' });
  expect(orb).toHaveAttribute('aria-expanded', 'false');
  expect(orb).toHaveAttribute('aria-controls', screen.getByText('Conversation').id);
  fireEvent.click(orb);
  expect(screen.getByText('Conversation')).toBeVisible();
  const minimise = screen.getByRole('button', { name: 'Minimise' });
  expect(minimise).toHaveFocus();
  expect(minimise).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('textbox')).toBe(composer);

  fireEvent.keyDown(minimise, { key: 'Escape' });
  expect(screen.getByText('Conversation')).not.toBeVisible();
  expect(screen.getByRole('button', { name: 'Chat' })).toHaveFocus();
  expect(screen.getByRole('textbox')).toBe(composer);
  expect(composer).toHaveValue('Make the goblins faster');
});

it('lets active voice handle Escape from the conversation header before minimising', () => {
  const { container } = render(
    <EditWorkspace
      game={<div />}
      chat={(view) => (
        <>
          {renderChat(view)}
          {createElement('aiur-composer')}
        </>
      )}
    />,
  );
  const composer = container.querySelector('aiur-composer')!;
  const closeVoice = vi.fn((event: KeyboardEvent) => event.preventDefault());
  composer.addEventListener('keydown', closeVoice, { once: true });

  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  const minimise = screen.getByRole('button', { name: 'Minimise' });
  expect(minimise).toHaveFocus();
  expect(fireEvent.keyDown(minimise, { key: 'Escape' })).toBe(false);
  expect(closeVoice).toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
  expect(screen.getByText('Conversation')).toBeVisible();

  fireEvent.keyDown(minimise, { key: 'Escape' });
  expect(screen.getByText('Conversation')).not.toBeVisible();
});

it('closes the chat on a swipe down its handle, not on a short drag', () => {
  const { container } = render(<EditWorkspace game={<div />} chat={renderChat} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  const handle = container.querySelector('.edit-workspace-chat-handle')!;
  fireEvent.pointerDown(handle, { clientY: 300 });
  fireEvent.pointerUp(handle, { clientY: 320 });
  expect(screen.getByText('Conversation')).toBeVisible();
  fireEvent.pointerDown(handle, { clientY: 300 });
  fireEvent.pointerUp(handle, { clientY: 380 });
  expect(screen.getByText('Conversation')).not.toBeVisible();
});

it('marks the orb unread when the agent replies while chat is minimised and clears it on open', () => {
  const { rerender } = render(<EditWorkspace game={<div />} chat={renderChat} lastReply={0} />);
  rerender(<EditWorkspace game={<div />} chat={renderChat} lastReply={1000} />);
  const unread = screen.getByRole('button', { name: 'Chat, new reply' });
  expect(unread).toHaveClass('ogm-glass-orb');
  expect(unread.querySelector('.ogm-glass-badge')).toBeInTheDocument();
  fireEvent.click(unread);
  rerender(<EditWorkspace game={<div />} chat={renderChat} lastReply={2000} />);
  fireEvent.click(screen.getByRole('button', { name: 'Minimise' }));
  expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument();
  rerender(<EditWorkspace game={<div />} chat={renderChat} lastReply={3000} />);
  expect(screen.getByRole('button', { name: 'Chat, new reply' })).toBeInTheDocument();
});

it('keeps both editing controls out of play mode', () => {
  render(<EditWorkspace game={<div>Game</div>} chat={renderChat} strip={renderStrip} editing={false} />);
  expect(screen.getByText('Game')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('Assets')).toBeNull();
});

it.each([844, 1440])('keeps only the visible strip registered with a %spx chat dock', (width) => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('min-width: 760px') || (width >= 1024 && query.includes('min-width: 1024px')),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <EditWorkspace
          game={<div>Game</div>}
          chat={renderChat}
          strip={(visible) => (
            <EditorAssetStrip
              gameId="game"
              visible={visible}
              scenesVisible={false}
              assetsReady={false}
              picksQuery={null}
              onOpenPicks={vi.fn()}
              onClosePicks={vi.fn()}
            />
          )}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const workspace = container.querySelector('.edit-workspace');
  const composer = screen.getByRole('textbox');
  const stripZone = () => workspace?.querySelector('.edit-workspace-strip [data-focus-zone]');
  expect(workspace).toHaveAttribute('data-chat-docked');
  expect(screen.getByText('Conversation')).toBeVisible();
  expect(screen.getByText('Game')).toBeVisible();
  if (width < 1024) expect(stripZone()).toBeNull();
  else expect(stripZone()).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Minimise' }));
  expect(workspace).not.toHaveAttribute('data-chat-docked');
  expect(stripZone()).toBeInTheDocument();
  expect(screen.getByRole('textbox')).toBe(composer);
});

it('reports how much space the inline strip and a growing composer need', () => {
  let resize: () => void;
  let height = 136;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { height: this.classList.contains('edit-workspace-actions') ? height : 0 } as DOMRect;
  });
  const { container } = render(<EditWorkspace game={<div />} chat={renderChat} strip={renderStrip} />);
  const workspace = container.querySelector<HTMLElement>('.edit-workspace')!;
  expect(workspace.style.getPropertyValue('--edit-bottom-controls')).toBe('136px');
  height = 180;
  act(() => resize());
  expect(workspace.style.getPropertyValue('--edit-bottom-controls')).toBe('180px');
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  expect(workspace.style.getPropertyValue('--edit-bottom-controls')).toBe('');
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
  fireEvent.click(screen.getByRole('button', { name: 'Minimise' }));

  rerender(<GameEditWorkspace game={<div />} conversation={conversation} editing={false} />);
  rerender(<GameEditWorkspace game={<div />} conversation={conversation} editing />);
  act(() => emitMessages!([]));
  act(() => emitMessages!([older, reply]));
  expect(screen.getByRole('button', { name: 'Chat' })).toBeInTheDocument();
});

it('closes chat when the panel navigation opens the map chooser', () => {
  const map = vi.fn();
  function Rail() {
    const navigation = usePanelNavigation();
    return (
      <button
        onClick={() => {
          navigation.closeChat();
          navigation.map();
        }}
      >
        Panel map
      </button>
    );
  }
  render(<EditWorkspace game={<div>Game</div>} chat={renderChat} editor={<Rail />} editorOpen onPanelMap={map} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  expect(screen.getByText('Conversation')).toBeVisible();
  fireEvent.click(screen.getByText('Panel map'));
  expect(map).toHaveBeenCalledOnce();
  expect(screen.getByText('Conversation')).not.toBeVisible();
});

it('opens the existing composer from editor panel navigation', () => {
  function AttachAssets() {
    const { openChat } = usePanelNavigation();
    return <button onClick={openChat}>Attach assets</button>;
  }
  render(<EditWorkspace game={<div />} chat={renderChat} editor={<AttachAssets />} editorOpen />);
  const composer = screen.getByRole('textbox', { name: 'Ask for a change' });
  expect(screen.getByText('Conversation')).not.toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Attach assets' }));
  expect(screen.getByText('Conversation')).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Ask for a change' })).toBe(composer);
  expect(screen.getByRole('button', { name: 'Minimise' })).toHaveFocus();
});

it('announces the editor save status after the play control moves to the top bar', () => {
  const { rerender } = render(<EditorSaveStatus saved="Saving" />);
  expect(screen.getByRole('status')).toHaveTextContent('Saving');
  rerender(<EditorSaveStatus saved="Saved" />);
  expect(screen.getByRole('status')).toHaveTextContent('Saved');
});
