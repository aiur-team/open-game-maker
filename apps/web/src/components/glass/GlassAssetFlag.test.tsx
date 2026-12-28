import { fireEvent, render, screen } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { GlassAssetFlag } from './GlassAssetFlag';

type Props = Omit<ComponentProps<typeof GlassAssetFlag>, 'note' | 'onNoteChange'>;

/** The host owns the note (dictation appends to it), so the tests hold it the same way. */
function Hosted(props: Props) {
  const [note, setNote] = useState('');
  return <GlassAssetFlag {...props} note={note} onNoteChange={setNote} />;
}

it('selects a game and sends its note, while preventing an empty or duplicate submission', () => {
  const onSend = vi.fn();
  const onClose = vi.fn();
  const props = {
    asset: { id: 'sword', name: 'Sword attack', pack: 'Quaternius UAL', image: '/sword.png' },
    games: [
      { id: 'dusk', title: 'Dusk Helm', image: '/dusk.png' },
      { id: 'blobs', title: 'Blobs', image: '/blobs.png' },
    ],
    onSend,
    onClose,
    onAttach: vi.fn(),
    onDictate: vi.fn(),
  };
  const { rerender } = render(<Hosted {...props} />);
  const send = screen.getByRole('button', { name: /send/i });
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Dusk Helm' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Heavy swing' } });
  fireEvent.click(screen.getByRole('button', { name: "Send to Dusk Helm's agent" }));
  expect(onSend).toHaveBeenCalledWith('dusk', 'Heavy swing');
  rerender(<Hosted {...props} pending />);
  expect(screen.getByRole('button', { name: "Send to Dusk Helm's agent" })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('forwards attachment and dictation actions to the host', () => {
  const onAttach = vi.fn();
  const onDictate = vi.fn();
  render(
    <Hosted
      asset={{ id: 'sword', name: 'Sword attack', pack: 'Quaternius UAL', image: '/sword.png' }}
      games={[]}
      onSend={vi.fn()}
      onClose={vi.fn()}
      onAttach={onAttach}
      onDictate={onDictate}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
  fireEvent.click(screen.getByRole('button', { name: 'Dictate' }));
  expect(onAttach).toHaveBeenCalledOnce();
  expect(onDictate).toHaveBeenCalledOnce();
});

it('hides dictation where the browser cannot transcribe', () => {
  render(
    <Hosted
      asset={{ id: 'sword', name: 'Sword attack', pack: 'Quaternius UAL', image: '/sword.png' }}
      games={[]}
      canDictate={false}
      onSend={vi.fn()}
      onClose={vi.fn()}
      onAttach={vi.fn()}
      onDictate={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Dictate' })).toBeNull();
});

it('shows generated art for a track without a cover, as the browser does', () => {
  const { container } = render(
    <Hosted
      asset={{ id: 'loop', name: 'Loop', kind: 'music', pack: 'Loops', packId: 'loops', audio: {} }}
      games={[]}
      onSend={vi.fn()}
      onClose={vi.fn()}
      onAttach={vi.fn()}
      onDictate={vi.fn()}
    />,
  );
  expect(container.querySelector('.ogm-asset-flag-header .asset-browser-audio-art')).toBeInTheDocument();
});
