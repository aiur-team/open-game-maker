import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { VoiceLive } from './VoiceLive';

it('keeps directional focus in VoiceLive and sends Back to the conversation', () => {
  const onChat = vi.fn();
  const onEnd = vi.fn();
  render(
    <VoiceLive
      muted={false}
      status="listening"
      turns={[{ id: 'user-1', speaker: 'user', text: 'Hello' }]}
      onMute={vi.fn()}
      onEnd={onEnd}
      onChat={onChat}
    />,
  );
  const mute = screen.getByRole('button', { name: 'Mute' });
  const end = screen.getByRole('button', { name: 'End' });
  const back = screen.getByRole('button', { name: 'Back to chat' });

  expect(mute).toHaveFocus();
  fireEvent.keyDown(mute, { key: 'ArrowRight' });
  expect(end).toHaveFocus();
  fireEvent.keyDown(end, { key: 'ArrowDown' });
  fireEvent.keyDown(back, { key: 'ArrowRight' });
  expect(back).toHaveFocus();
  fireEvent.keyDown(back, { key: 'Escape' });
  expect(onChat).toHaveBeenCalledOnce();
  expect(onEnd).not.toHaveBeenCalled();
});
