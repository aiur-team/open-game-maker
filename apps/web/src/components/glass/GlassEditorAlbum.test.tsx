import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GlassBoardButton, GlassEditorAlbum, GlassEditorTrack } from '.';

describe('GlassEditorAlbum', () => {
  it('draws the head from the boards: name, note, count and one button', () => {
    render(
      <GlassEditorAlbum
        label="Dungeon pool"
        note="Floors 1–9"
        count={2}
        action={<GlassBoardButton className="gb round" aria-label="New scene" />}
      >
        <GlassEditorTrack name="Torch hall" />
      </GlassEditorAlbum>,
    );
    const album = screen.getByRole('region', { name: 'Dungeon pool' });
    expect(album.querySelector('.ab-ahead')?.textContent).toBe('Dungeon poolFloors 1–92');
    expect(within(album).getByRole('button', { name: 'New scene' })).toBeVisible();
    expect(within(album).getByText('Torch hall')).toHaveClass('ab-tname');
  });

  it('leaves out the note, the count and the button of a plain list', () => {
    render(<GlassEditorAlbum label="Draft scenes" />);
    expect(screen.getByRole('region', { name: 'Draft scenes' }).innerHTML).toBe(
      '<div class="mpk ab-ahead"><span class="mt"><span class="h3">Draft scenes</span></span></div>',
    );
  });
});

describe('GlassEditorTrack', () => {
  it('opens from the row, and keeps its picture and its last button apart', () => {
    const opened = vi.fn();
    const played = vi.fn();
    const removed = vi.fn();
    render(
      <GlassEditorTrack
        name="Dark Whispers"
        current
        onOpen={opened}
        art={<GlassBoardButton className="ab-art" aria-label="Play" aria-pressed={false} onClick={played} />}
        action={<GlassBoardButton className="gb round" aria-label="Remove" onClick={removed} />}
      >
        <span className="ab-tsub">3:56</span>
      </GlassEditorTrack>,
    );
    const row = screen.getByRole('button', { name: /Dark Whispers/u });
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(row.parentElement).toHaveAttribute('aria-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(opened).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect([opened, played, removed].map((call) => call.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('is plain text when it opens nothing', () => {
    render(<GlassEditorTrack name="Boss theme" dimmed />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Boss theme').closest('.ab-track')).toHaveClass('dis');
    expect(screen.getByText('Boss theme').closest('.ab-track')).not.toHaveAttribute('aria-current');
  });
});
