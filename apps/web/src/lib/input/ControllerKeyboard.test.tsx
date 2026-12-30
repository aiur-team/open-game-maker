import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { GamepadPoller } from '@gm/host';
import { vi } from 'vitest';
import { describe, expect, it } from 'vitest';
import { defineComposer } from '@aiur/conversation';

import { ControllerKeyboard } from './ControllerKeyboard';

function Form({ numeric = false }: { numeric?: boolean }) {
  const [value, setValue] = useState(numeric ? '12' : 'a@example.com');
  return (
    <>
      <label htmlFor="entry">{numeric ? 'Enter code' : 'Email'}</label>
      <input
        id="entry"
        type={numeric ? 'text' : 'email'}
        inputMode={numeric ? 'numeric' : undefined}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <output>{value}</output>
      <ControllerKeyboard />
    </>
  );
}

function confirm(target: Element) {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'ogmGamepad', { value: true });
  fireEvent(target, event);
}

describe('controller keyboard', () => {
  it('edits an existing email with shift and symbols and commits it to the existing field', () => {
    render(<Form />);
    const input = screen.getByRole('textbox', { name: 'Email' });
    input.focus();
    confirm(input);
    expect(screen.getByRole('dialog', { name: 'Keyboard' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Shift' }));
    fireEvent.click(screen.getByRole('button', { name: 'M' }));
    fireEvent.click(screen.getByRole('button', { name: 'Symbols' }));
    fireEvent.click(screen.getByRole('button', { name: '!' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(input).toHaveValue('a@example.coM!');
    expect(screen.getByText('a@example.coM!')).toBeVisible();
    expect(input).toHaveFocus();
  });

  it('uses a numeric keypad for codes and cancels without changing the field', () => {
    render(<Form numeric />);
    const input = screen.getByRole('textbox', { name: 'Enter code' });
    input.focus();
    confirm(input);
    expect(screen.getByRole('dialog', { name: 'Numeric keyboard' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Shift' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(input).toHaveValue('12');
    expect(input).toHaveFocus();
  });
});

it('names the field it types into by its aria-label when it has no label element', () => {
  render(
    <>
      <textarea aria-label="Review note" defaultValue="" />
      <ControllerKeyboard />
    </>,
  );
  const note = screen.getByRole('textbox', { name: 'Review note' });
  note.focus();
  confirm(note);
  expect(screen.getByRole('dialog', { name: 'Keyboard' })).toHaveTextContent('Review note');
});

it('enters signed decimal values into number fields', () => {
  function DecimalField() {
    const [value, setValue] = useState('');
    return (
      <>
        <label htmlFor="decimal">Amount</label>
        <input id="decimal" type="number" value={value} onChange={(event) => setValue(event.target.value)} />
        <ControllerKeyboard />
      </>
    );
  }
  render(<DecimalField />);
  const field = screen.getByRole('spinbutton', { name: 'Amount' });
  field.focus();
  confirm(field);
  for (const key of ['-', '0', '.', '1', '2', '5']) fireEvent.click(screen.getByRole('button', { name: key }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(field).toHaveValue(-0.125);
});

it('captures the game host while the app keyboard is open and blocks held input on close', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  const pad = {
    id: 'standard',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 1,
    axes: [0, 0, 0, 0],
    buttons,
  };
  const old = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
  const host = new GamepadPoller({ document, getGamepads: () => [pad], raf: () => 1, cancelRaf: () => {} });
  const frames = vi.fn();
  host.setMapping({ jump: 'south' }, { jump: 'button' });
  host.onFrame(frames);
  host.start();
  try {
    buttons[0] = { pressed: true, touched: true, value: 1 };
    host.poll(0);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
    render(<Form />);
    const field = screen.getByRole('textbox', { name: 'Email' });
    field.focus();
    confirm(field);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: false }, cancelPending: true }));
    const count = frames.mock.calls.length;
    host.poll(16);
    expect(frames).toHaveBeenCalledTimes(count);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    host.poll(32);
    expect(frames.mock.calls.slice(count).every(([frame]) => frame.actions.jump === false)).toBe(true);
    buttons[0] = { pressed: false, touched: false, value: 0 };
    host.poll(48);
    buttons[0] = { pressed: true, touched: true, value: 1 };
    host.poll(64);
    expect(frames).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { jump: true } }));
  } finally {
    host.stop();
    if (old) Object.defineProperty(navigator, 'getGamepads', old);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  }
});

it('opens before a dialog can submit or consume controller confirm', () => {
  const submit = vi.fn();
  render(
    <>
      <div
        role="dialog"
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            submit();
          }
        }}
      >
        <label htmlFor="dialog-entry">Name</label>
        <input id="dialog-entry" />
      </div>
      <ControllerKeyboard />
    </>,
  );
  const input = screen.getByRole('textbox', { name: 'Name' });
  input.focus();
  confirm(input);
  expect(screen.getByRole('dialog', { name: 'Keyboard' })).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
});

it('opens and updates the real shadow-root composer without sending its draft', () => {
  defineComposer();
  const composer = document.createElement('aiur-composer') as HTMLElement & { value: string };
  document.body.append(composer);
  const input = composer.shadowRoot!.querySelector('textarea')!;
  const send = vi.fn();
  composer.addEventListener('aiur-send', send);
  render(<ControllerKeyboard />);
  input.focus();
  confirm(input);
  expect(screen.getByRole('dialog', { name: 'Keyboard' })).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'q' }));
  fireEvent.click(screen.getByRole('button', { name: 'New line' }));
  fireEvent.click(screen.getByRole('button', { name: 'w' }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(composer.value).toBe('q\nw');
  expect(send).not.toHaveBeenCalled();
  expect(composer.shadowRoot!.activeElement).toBe(input);
  composer.remove();
});
