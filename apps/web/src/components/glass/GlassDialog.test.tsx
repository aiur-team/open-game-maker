import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GlassDialog } from './GlassDialog';

it('uses the shared dialog semantics and closes on Escape', () => {
  const close = vi.fn();
  render(
    <GlassDialog title="Settings" onClose={close}>
      <button>Done</button>
    </GlassDialog>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Settings' });
  expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
}, 30_000);

it('keeps focus in a dialog with no interactive children', () => {
  render(
    <GlassDialog title="Empty" onClose={() => undefined}>
      Nothing to change.
    </GlassDialog>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Empty' });
  expect(dialog).toHaveFocus();
  const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  dialog.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(dialog).toHaveFocus();
}, 30_000);

it('keeps focus inside when controls appear after an initially empty dialog', () => {
  const { rerender } = render(<GlassDialog title="Loading" onClose={() => undefined} />);
  const dialog = screen.getByRole('dialog', { name: 'Loading' });
  expect(dialog).toHaveFocus();
  rerender(
    <GlassDialog title="Loading" onClose={() => undefined}>
      <button>First</button>
      <button>Last</button>
    </GlassDialog>,
  );
  fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
  expect(screen.getByRole('button', { name: 'Last' })).toHaveFocus();
  dialog.focus();
  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
}, 30_000);

// A task's window folds its message bar away while a request is open, and the bar is its last control.
it('keeps Tab inside when the first or last control is folded away', () => {
  render(
    <GlassDialog title="Task" onClose={() => undefined}>
      <div inert>
        <button>Folded first</button>
      </div>
      <button>Close</button>
      <button>Send review</button>
      <div inert>
        <button>Record</button>
      </div>
    </GlassDialog>,
  );
  const [close, send] = [screen.getByRole('button', { name: 'Close' }), screen.getByRole('button', { name: /Send/ })];
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(send).toHaveFocus();
  fireEvent.keyDown(send, { key: 'Tab' });
  expect(close).toHaveFocus();
}, 30_000);

it('prevents a blank inline scrim press from moving focus outside the dialog', () => {
  const close = vi.fn();
  render(
    <GlassDialog title="Saves" inline onClose={close}>
      <button>Back</button>
    </GlassDialog>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Saves' });
  const back = screen.getByRole('button', { name: 'Back' });
  const press = () => new Event('pointerdown', { bubbles: true, cancelable: true });

  expect(fireEvent(dialog.parentElement!, press())).toBe(false);
  expect(fireEvent(back, press())).toBe(true);
  fireEvent.click(dialog.parentElement!);
  expect(close).not.toHaveBeenCalled();
  expect(back).toHaveFocus();
  fireEvent.keyDown(back, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
});

it('dismisses an opt-in dialog only when the scrim itself is clicked', () => {
  const close = vi.fn();
  render(
    <GlassDialog title="Assets" closeOnBackdrop onClose={close}>
      <button>Keep browsing</button>
    </GlassDialog>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Assets' });

  fireEvent.click(screen.getByRole('button', { name: 'Keep browsing' }));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(dialog.parentElement!);
  expect(close).toHaveBeenCalledOnce();
});

it('adds a layout class and can be an alert dialog', () => {
  render(
    <GlassDialog
      title="Delete?"
      role="alertdialog"
      className="place-me"
      backdropClassName="scrim-me"
      onClose={() => undefined}
    >
      <button>Cancel</button>
    </GlassDialog>,
  );
  const dialog = screen.getByRole('alertdialog', { name: 'Delete?' });
  expect(dialog).toHaveClass('ogm-glass-sheet', 'ogm-dialog', 'place-me');
  expect(dialog.parentElement).toHaveClass('ogm-glass-scrim', 'scrim-me');
}, 30_000);

it('adds layout and hook classes to the sheet and scrim without dropping the library classes', () => {
  render(
    <GlassDialog
      title="Conversation"
      className="conversation-dialog"
      backdropClassName="job-conversation-backdrop"
      onClose={() => undefined}
    />,
  );
  expect(screen.getByRole('dialog', { name: 'Conversation' }).parentElement).toHaveClass(
    'ogm-glass-scrim',
    'job-conversation-backdrop',
  );
  expect(screen.getByRole('dialog', { name: 'Conversation' })).toHaveClass(
    'ogm-glass-pane',
    'ogm-glass-sheet',
    'ogm-dialog',
    'conversation-dialog',
  );
}, 30_000);

it('keeps portalled live voice keyboard and pointer events inside the call', () => {
  const outerClick = vi.fn();
  const outerPointerDown = vi.fn();
  const toggleMute = vi.fn();
  render(
    <GlassDialog title="Conversation" onClose={() => undefined}>
      <button>Outer action</button>
      <div onClick={outerClick} onPointerDown={outerPointerDown}>
        <GlassDialog variant="live-voice" title="Live voice" onClose={() => undefined}>
          <button onClick={toggleMute}>Mute</button>
          <button>Back to chat</button>
        </GlassDialog>
      </div>
    </GlassDialog>,
  );
  const mute = screen.getByRole('button', { name: 'Mute' });
  mute.focus();
  expect(fireEvent.keyDown(mute, { key: 'Tab' })).toBe(true);
  expect(mute).toHaveFocus();
  fireEvent.pointerDown(mute);
  fireEvent.click(mute);
  expect(outerClick).not.toHaveBeenCalled();
  expect(outerPointerDown).not.toHaveBeenCalled();
  expect(toggleMute).toHaveBeenCalledOnce();
}, 30_000);
