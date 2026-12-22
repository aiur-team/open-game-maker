import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OtherTile } from './OtherTile';

afterEach(() => cleanup());

describe('OtherTile dictation', () => {
  it('opens a small text field immediately for Genre and never starts dictation', () => {
    const dictation = { pressStart: vi.fn(), pressEnd: vi.fn(), on: vi.fn(() => vi.fn()) };
    const onChange = vi.fn();
    render(<OtherTile title="Genre" full={false} onChange={onChange} dictation={dictation} maxLength={12} />);
    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    const field = screen.getByRole('textbox', { name: 'Your own genre' });
    expect(field).toHaveAttribute('rows', '2');
    expect(field).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Say it' })).toBeNull();
    expect(dictation.on).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'Harbour puzzle game' } });
    expect(onChange).toHaveBeenLastCalledWith('Harbour puzz');
    fireEvent.change(field, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it('keeps the field open while a genre saved earlier is cleared and retyped', () => {
    function SavedGenre() {
      const [genre, setGenre] = useState<string | undefined>('Harbour puzzle');
      return <OtherTile title="Genre" full={false} value={genre} onChange={setGenre} />;
    }
    render(<SavedGenre />);
    const field = screen.getByRole('textbox', { name: 'Your own genre' });
    expect(field).not.toHaveFocus();
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.change(field, { target: { value: 'Rally' } });
    expect(screen.getByRole('textbox', { name: 'Your own genre' })).toBe(field);
    expect(field).toHaveValue('Rally');
  });

  it('marks a picked Other tile for limit feedback', () => {
    render(<OtherTile title="Vibe" value="Moonlit" full limitFeedback={1} onChange={vi.fn()} onFull={vi.fn()} />);

    const tile = screen.getByText('“Moonlit”').closest('.new-other');
    expect(tile).toHaveClass('new-limit-shake');
    expect(tile).toHaveAttribute('data-limit-feedback', '1');
  });

  it('keeps a final transcript editable until Add', () => {
    let listener: ((transcript: { kind: 'partial' | 'final'; text: string }) => void) | undefined;
    const onChange = vi.fn();
    const dictation = {
      pressStart: vi.fn(),
      pressEnd: vi.fn(),
      on: vi.fn((_event: 'transcript', next: typeof listener) => {
        listener = next;
        return vi.fn();
      }),
    };
    render(<OtherTile title="Vibe" full={false} onChange={onChange} onFull={vi.fn()} dictation={dictation} />);

    expect(screen.getByRole('button', { name: 'Other' })).toHaveClass('qt');
    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    act(() => listener?.({ kind: 'final', text: 'Moonlit and cozy' }));

    const transcript = screen.getByRole('textbox', { name: 'Your own vibe' });
    expect(transcript).toHaveValue('Moonlit and cozy');
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(transcript, { target: { value: 'Moonlit and quiet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onChange).toHaveBeenCalledWith('Moonlit and quiet');
  });

  it('ends dictation and removes its listener when unmounted', () => {
    const off = vi.fn();
    const dictation = {
      pressStart: vi.fn(),
      pressEnd: vi.fn(),
      on: vi.fn(() => off),
    };
    const view = render(
      <OtherTile title="Vibe" full={false} onChange={vi.fn()} onFull={vi.fn()} dictation={dictation} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    expect(screen.getByRole('button', { name: 'Say it' })).toBeEnabled();
    view.unmount();

    expect(dictation.pressEnd).toHaveBeenCalledOnce();
    expect(off).toHaveBeenCalledOnce();
  });

  it('uses the same available length for dictated and edited text', () => {
    let listener: ((transcript: { kind: 'final'; text: string }) => void) | undefined;
    const dictation = {
      pressStart: vi.fn(),
      pressEnd: vi.fn(),
      on: (_event: 'transcript', next: typeof listener) => {
        listener = next;
        return vi.fn();
      },
    };
    const onChange = vi.fn();
    render(<OtherTile title="World" full={false} maxLength={8} onChange={onChange} dictation={dictation} />);
    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    act(() => listener?.({ kind: 'final', text: 'Moon base and beyond' }));
    const transcript = screen.getByRole('textbox', { name: 'Your own world' });
    expect(transcript).toHaveValue('Moon bas');
    fireEvent.change(transcript, { target: { value: 'Very long world' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onChange).toHaveBeenCalledWith('Very lon');
  });
});

describe('OtherTile library controls (core 2423)', () => {
  it('draws a filled Other as a glass pane with orb actions', () => {
    render(<OtherTile title="Vibe" value="Moonlit" full={false} onChange={vi.fn()} onFull={vi.fn()} />);
    expect(screen.getByText('“Moonlit”').closest('.new-other')).toHaveClass('ogm-glass-pane', 'ogm-tint');
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveClass('ogm-glass-orb');
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveClass('ogm-glass-orb');
  });

  it('draws the pick and typing faces with library buttons and field', () => {
    const dictation = { pressStart: vi.fn(), pressEnd: vi.fn(), on: vi.fn(() => vi.fn()) };
    render(<OtherTile title="Vibe" full={false} onChange={vi.fn()} onFull={vi.fn()} dictation={dictation} />);
    fireEvent.click(screen.getByRole('button', { name: 'Other' }));
    const sayIt = screen.getByRole('button', { name: 'Say it' });
    expect(sayIt).toHaveClass('ogm-glass-button');
    expect(sayIt.closest('.new-other')).toHaveClass('ogm-glass-pane');
    fireEvent.pointerDown(sayIt, { pointerId: 1 });
    expect(dictation.pressStart).toHaveBeenCalledOnce();
    fireEvent.pointerUp(sayIt, { pointerId: 1 });
    expect(dictation.pressEnd).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Type it' }));
    expect(screen.getByRole('textbox', { name: 'Your own vibe' })).toHaveClass('ogm-glass-input');
    expect(screen.getByRole('button', { name: 'Add' })).toHaveClass('ogm-glass-button', 'ogm-tone-go');
  });
});
