import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
const voice = vi.hoisted(() => ({ start: vi.fn(), end: vi.fn(), on: vi.fn() }));
vi.mock('@ogm/voice-client', () => ({
  BrowserDictation: class {
    static isSupported() {
      return true;
    }
    pressStart = voice.start;
    pressEnd = voice.end;
    on = voice.on;
  },
}));
import { CatalogueSearch } from './CatalogueSearch';

describe('catalogue search', () => {
  it('starts and stops dictation from the keyboard and applies final speech', () => {
    let listener: ((value: { kind: string; text: string }) => void) | undefined;
    voice.on.mockImplementation((_event, callback) => {
      listener = callback;
      return () => {};
    });
    const change = vi.fn();
    render(<CatalogueSearch value="" onChange={change} />);
    const button = screen.getByRole('button', { name: 'Dictate' });
    fireEvent.keyDown(button, { key: ' ' });
    fireEvent.keyUp(button, { key: ' ' });
    expect(voice.start).toHaveBeenCalledOnce();
    expect(voice.end).toHaveBeenCalledOnce();
    listener?.({ kind: 'partial', text: 'ignore' });
    listener?.({ kind: 'final', text: 'stone walls' });
    expect(change).toHaveBeenCalledExactlyOnceWith('stone walls');
  }, 30_000);
});

it('does not overwrite newer typing with a late or empty dictation result', () => {
  let listener: ((value: { kind: string; text: string }) => void) | undefined;
  voice.on.mockImplementation((_event, callback) => {
    listener = callback;
    return () => {};
  });
  const change = vi.fn();
  render(<CatalogueSearch value="" onChange={change} />);
  const button = screen.getByRole('button', { name: 'Dictate' });
  fireEvent.keyDown(button, { key: 'Enter' });
  fireEvent.keyUp(button, { key: 'Enter' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Search the catalogue' }), { target: { value: 'typed' } });
  fireEvent.keyDown(button, { key: 'Enter' });
  listener?.({ kind: 'final', text: 'old speech' });
  expect(change).toHaveBeenCalledExactlyOnceWith('typed');
  fireEvent.keyDown(button, { key: 'Enter' });
  fireEvent.keyUp(button, { key: 'Enter' });
  listener?.({ kind: 'final', text: '  ' });
  expect(change).toHaveBeenCalledTimes(1);
}, 30_000);

it('keeps the dictated query when releasing the microphone immediately produces final speech', () => {
  let listener: ((value: { kind: string; text: string }) => void) | undefined;
  voice.on.mockImplementation((_event, callback) => {
    listener = callback;
    return () => {};
  });
  voice.end.mockImplementationOnce(() => listener?.({ kind: 'final', text: 'Serif' }));

  function Search() {
    const [value, setValue] = useState('');
    return <CatalogueSearch value={value} onChange={setValue} clearLabel="Clear font search" />;
  }

  render(<Search />);
  const microphone = screen.getByRole('button', { name: 'Dictate' });
  Object.defineProperty(microphone, 'setPointerCapture', { value: vi.fn() });
  fireEvent.pointerDown(microphone);
  fireEvent.pointerUp(microphone);
  fireEvent.click(microphone);

  const query = screen.getByRole('textbox', { name: 'Search the catalogue' });
  expect(query).toHaveValue('Serif');
  fireEvent.click(screen.getByRole('button', { name: 'Clear font search' }));
  expect(query).toHaveValue('');
  expect(query).toHaveFocus();
});

it('shows that it listens while the microphone is held, and stops when dictation fails', () => {
  const listeners = new Map<string, (value: unknown) => void>();
  voice.on.mockImplementation((event, callback) => {
    listeners.set(event, callback);
    return () => {};
  });
  render(<CatalogueSearch value="" onChange={vi.fn()} />);
  const microphone = screen.getByRole('button', { name: 'Dictate' });
  Object.defineProperty(microphone, 'setPointerCapture', { value: vi.fn() });
  expect(microphone).not.toHaveAttribute('data-listening');
  fireEvent.pointerDown(microphone);
  expect(microphone).toHaveAttribute('data-listening');
  fireEvent.pointerUp(microphone);
  expect(microphone).not.toHaveAttribute('data-listening');
  act(() => listeners.get('transcript')!({ kind: 'final', text: '' }));
  fireEvent.keyDown(microphone, { key: 'Enter' });
  expect(microphone).toHaveAttribute('data-listening');
  act(() => listeners.get('error')!({ code: 'mic_denied', message: 'Microphone permission denied.' }));
  expect(microphone).not.toHaveAttribute('data-listening');
});
