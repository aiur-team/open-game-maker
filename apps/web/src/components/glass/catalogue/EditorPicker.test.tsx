import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditorPicker } from './EditorPicker';

vi.mock('./AudioPreview', () => ({
  AudioPreview: ({
    candidates,
    onChoose,
  }: {
    candidates: { title: string }[];
    onChoose(value: unknown, trigger: HTMLButtonElement): void;
  }) => <button onClick={(event) => onChoose(candidates[1], event.currentTarget)}>{candidates[1]?.title}</button>,
}));
vi.mock('./AnimationPreview', () => ({
  AnimationPreview: ({
    clips,
    onClipSelect,
    compact,
  }: {
    clips: { name: string; note?: string }[];
    onClipSelect(index: number): void;
    compact?: boolean;
  }) => (
    <>
      <button onClick={() => onClipSelect(1)}>{clips[1]?.name}</button>
      <output aria-label="layout">{compact ? 'compact' : 'full'}</output>
      <output aria-label="notes">{clips.map((clip) => clip.note ?? '-').join(',')}</output>
    </>
  ),
}));

const assets = [
  { id: 'a', title: 'First', source: '/a', pack: 'Pack', license: 'CC0', duration: 1, clip: 'idle' },
  { id: 'b', title: 'Second', source: '/b', pack: 'Pack', license: 'CC0', duration: 2, clip: 'attack' },
];

describe('editor picker', () => {
  it('prevents opening the catalogue when the editor is still saving', () => {
    const add = vi.fn();
    const pending = { addDisabled: true };
    render(
      <EditorPicker
        title="Music"
        kind="music"
        assets={assets}
        current={{ id: 'a' }}
        onAdd={add}
        onUndo={vi.fn()}
        onSwap={vi.fn()}
        {...pending}
      />,
    );
    const button = screen.getByRole('button', { name: 'Add from the catalogue' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(add).not.toHaveBeenCalled();
  });

  it.each(['music', 'animation'] as const)('commits the selected %s only on swap', (kind) => {
    const swap = vi.fn();
    render(
      <EditorPicker
        title="Slot"
        kind={kind}
        assets={assets}
        current={{ id: 'a', clip: 'idle' }}
        onAdd={vi.fn()}
        onUndo={vi.fn()}
        onSwap={swap}
      />,
    );
    expect(screen.getByRole('button', { name: 'Swap to First' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: kind === 'music' ? 'Second' : 'attack' }));
    expect(swap).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Swap to Second' }));
    expect(swap).toHaveBeenCalledWith({ id: 'b', clip: 'attack' });
  });

  it('preserves the clip when two animations share a catalogue card', () => {
    const swap = vi.fn();
    const clips = [assets[0]!, { ...assets[1]!, id: 'a' }];
    render(
      <EditorPicker
        title="Attack"
        kind="animation"
        assets={clips}
        current={{ id: 'a', clip: 'idle' }}
        onAdd={vi.fn()}
        onUndo={vi.fn()}
        onSwap={swap}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'attack' }));
    fireEvent.click(screen.getByRole('button', { name: 'Swap to Second' }));
    expect(swap).toHaveBeenCalledWith({ id: 'a', clip: 'attack' });
  });

  it('marks the current clip and opens compare from the header', () => {
    render(
      <EditorPicker
        title="Hero · attack"
        kind="animation"
        assets={assets}
        current={{ id: 'b', clip: 'attack' }}
        onAdd={vi.fn()}
        onUndo={vi.fn()}
        onSwap={vi.fn()}
      />,
    );
    expect(screen.getByRole('status', { name: 'notes' })).toHaveTextContent('Now,-');
    expect(screen.getByRole('status', { name: 'layout' })).toHaveTextContent('compact');
    fireEvent.click(screen.getByRole('button', { name: 'Compare with now' }));
    expect(screen.getByRole('status', { name: 'layout' })).toHaveTextContent('full');
  });
});
