import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { GlassDialog } from '../../components/glass';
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
  });
});

function showPointTarget(element: HTMLElement) {
  document.body.append(element);
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 32, 32));
}

it('opens the existing conversation from its newest line', () => {
  useThreadStore.setState({
    open: false,
    owner: 'owner',
    loaded: true,
    journal: [{ id: '1', pos: 1, role: 'executor', text: 'Ready for review', attachments: [] }],
  });
  render(<ChatBar creatorId="owner" />);
  const newest = screen.getByText('Ready for review');
  expect(document.body).toHaveClass('has-executor-chat-bar');
  fireEvent.click(newest);
  expect(useThreadStore.getState().open).toBe(true);
  expect(newest).not.toBeVisible();
  expect(document.body).not.toHaveClass('has-executor-chat-bar');
  act(() => closeThread());
  expect(newest).toBeVisible();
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

it('shows the unread reply count', () => {
  markSeen('owner', 1);
  useThreadStore.setState({
    open: false,
    owner: 'owner',
    loaded: true,
    journal: [{ id: '2', pos: 2, role: 'executor', text: 'New reply', attachments: [] }],
  });
  render(<ChatBar creatorId="owner" />);
  expect(
    screen.getAllByRole('button', { name: 'Open the Executor chat' })[0]?.querySelector('.ogm-glass-badge'),
  ).toHaveTextContent('1');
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
