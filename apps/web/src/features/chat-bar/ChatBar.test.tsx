import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { GlassDialog } from '../../components/glass';
import { composerControls, enterComposerText } from '../build-chat/composer.testing';
import { ExecutorThread } from '../executor-thread/ExecutorThread';
import { closeThread, markSeen, useThreadStore } from '../executor-thread/thread';
import { ChatBar } from './ChatBar';
import { PointOverlay } from './PointOverlay';
import * as pointCapture from './point-capture';

afterEach(() => {
  cleanup();
  localStorage.clear();
  useThreadStore.setState({
    open: false,
    owner: undefined,
    journal: [],
    queued: [],
    local: [],
    loaded: false,
    pointed: undefined,
    draft: '',
  });
});

function showPointTarget(element: HTMLElement) {
  document.body.append(element);
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 32, 32));
}

it('shows the placeholder instead of the last message when collapsed with history', () => {
  useThreadStore.setState({
    open: false,
    owner: 'owner',
    loaded: true,
    journal: [{ id: '1', pos: 1, role: 'executor', text: 'Ready for review', attachments: [] }],
  });
  render(<ChatBar creatorId="owner" />);
  expect(screen.queryByText('Ready for review')).toBeNull();
  const placeholder = screen.getByText('Message');
  expect(placeholder.closest('button')).toHaveAttribute('data-placeholder', '');
  expect(
    screen.getAllByRole('button', { name: 'Open the Executor chat' })[0]?.querySelector('.ogm-glass-badge'),
  ).toBeNull();
  expect(document.body).toHaveClass('has-executor-chat-bar');
  fireEvent.click(placeholder);
  expect(useThreadStore.getState().open).toBe(true);
  expect(placeholder).not.toBeVisible();
  expect(document.body).not.toHaveClass('has-executor-chat-bar');
  act(() => closeThread());
  expect(placeholder).toBeVisible();
});

it('enters point mode and can cancel it', () => {
  render(<ChatBar creatorId="owner" />);
  fireEvent.click(screen.getByRole('button', { name: 'Point at something' }));
  expect(screen.getByRole('button', { name: 'Comment on this' })).toBeDisabled();
  const cancel = screen.getByRole('button', { name: 'Cancel pointing' });
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  expect(screen.getByRole('button', { name: 'Point at something' })).toHaveFocus();
});

it('cancels the screenshot and keeps the thread closed when Escape is pressed during capture', async () => {
  const original = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
  const button = document.createElement('button');
  showPointTarget(button);
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [button] });
  const capture = vi.spyOn(pointCapture, 'cropAround').mockImplementation(() => new Promise(() => {}));
  try {
    const { container } = render(<ChatBar creatorId="owner" />);
    fireEvent.click(screen.getByRole('button', { name: 'Point at something' }));
    const overlay = container.querySelector('[data-gm-overlay-allowed]')!;
    fireEvent.pointerDown(overlay, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole('button', { name: 'Comment on this' }));
    expect(capture.mock.calls[0]?.[2].aborted).toBe(false);

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(capture.mock.calls[0]?.[2].aborted).toBe(true);
    expect(useThreadStore.getState().open).toBe(false);
    expect(screen.getByRole('button', { name: 'Point at something' })).toHaveFocus();
  } finally {
    button.remove();
    capture.mockRestore();
    if (original) Object.defineProperty(document, 'elementsFromPoint', original);
    else Reflect.deleteProperty(document, 'elementsFromPoint');
  }
});

it('restores focus to the point button when the pointed conversation closes', async () => {
  function Conversation() {
    const open = useThreadStore((state) => state.open);
    return open ? <GlassDialog title="Executor" onClose={closeThread} /> : null;
  }

  const original = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
  const button = document.createElement('button');
  showPointTarget(button);
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [button] });
  const capture = vi.spyOn(pointCapture, 'cropAround').mockResolvedValue(undefined);
  try {
    const { container } = render(
      <>
        <ChatBar creatorId="owner" />
        <Conversation />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Point at something' }));
    fireEvent.pointerDown(container.querySelector('[data-gm-overlay-allowed]')!, { clientX: 10, clientY: 10 });
    const confirm = screen.getByRole('button', { name: 'Comment on this' });
    confirm.focus();
    fireEvent.click(confirm);
    const dialog = await screen.findByRole('dialog', { name: 'Executor' });
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Point at something' })).toHaveFocus();
  } finally {
    button.remove();
    capture.mockRestore();
    if (original) Object.defineProperty(document, 'elementsFromPoint', original);
    else Reflect.deleteProperty(document, 'elementsFromPoint');
  }
});

it('marks an unread reply with a dot on the chat icon and no text', () => {
  markSeen('owner', 1);
  useThreadStore.setState({
    open: false,
    owner: 'owner',
    loaded: true,
    journal: [{ id: '2', pos: 2, role: 'executor', text: 'New reply', attachments: [] }],
  });
  render(<ChatBar creatorId="owner" />);
  expect(screen.queryByText('New reply')).toBeNull();
  expect(screen.getByText('Message')).toBeVisible();
  const dot = screen.getAllByRole('button', { name: 'Open the Executor chat' })[0]?.querySelector('.ogm-glass-badge');
  expect(dot).not.toBeNull();
  expect(dot).toHaveTextContent('');
  fireEvent.click(screen.getAllByRole('button', { name: 'Open the Executor chat' })[0]!);
  act(() => closeThread());
  expect(
    screen.getAllByRole('button', { name: 'Open the Executor chat' })[0]?.querySelector('.ogm-glass-badge'),
  ).toBeNull();
});

it('keeps a typed draft visible when collapsed and restores it on reopen', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ token: 'test-token', url: 'wss://voice.example.test' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );
  try {
    useThreadStore.setState({
      open: false,
      owner: 'owner',
      loaded: true,
      journal: [{ id: '1', pos: 1, role: 'executor', text: 'Last answer', attachments: [] }],
    });
    render(
      <>
        <ChatBar creatorId="owner" />
        <ExecutorThread creatorId="owner" title="Executor" context={{}} commands={[]} onOpenCommand={vi.fn()} />
      </>,
    );
    expect(screen.queryByText('Last answer')).toBeNull();
    fireEvent.click(screen.getByText('Message'));
    expect(screen.getByText('Last answer')).toBeVisible();
    enterComposerText('Make the jump higher');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Last answer')).toBeNull();
    expect(screen.queryByText('Message')).toBeNull();
    const draft = screen.getByText('Make the jump higher');
    expect(draft).toBeVisible();
    expect(draft.closest('button')).not.toHaveAttribute('data-placeholder');
    fireEvent.click(draft);
    expect(composerControls().input).toHaveValue('Make the jump higher');
  } finally {
    cleanup();
    vi.unstubAllGlobals();
  }
});

it('keeps a clicked element selected while the pointer moves to confirm', () => {
  const button = document.createElement('button');
  button.className = 'ogm-glass-button';
  const other = document.createElement('div');
  other.className = 'ogm-glass-pane';
  showPointTarget(button);
  showPointTarget(other);
  const original = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint');
  const elementsFromPoint = vi.fn().mockReturnValueOnce([button]).mockReturnValue([other]);
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: elementsFromPoint });
  try {
    const { container } = render(<PointOverlay onClose={vi.fn()} />);
    const overlay = container.querySelector('[data-gm-overlay-allowed]')!;
    fireEvent(overlay, new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
    expect(container.querySelector('.executor-point-name')).toHaveTextContent('GlassButton');
    const move = new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 20 });
    Object.defineProperty(move, 'pointerType', { value: 'mouse' });
    fireEvent(overlay, move);
    expect(container.querySelector('.executor-point-name')).toHaveTextContent('GlassButton');
    expect(elementsFromPoint).toHaveBeenCalledTimes(1);
  } finally {
    button.remove();
    other.remove();
    if (original) Object.defineProperty(document, 'elementsFromPoint', original);
    else Reflect.deleteProperty(document, 'elementsFromPoint');
  }
});
