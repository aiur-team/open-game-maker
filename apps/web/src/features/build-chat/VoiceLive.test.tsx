import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { VoiceLive } from './VoiceLive';
import { clearPointing, startPointing } from '../editor/point/point-store';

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

it('uses the shared speaker bubbles and updates the agent reply in place', () => {
  const controls = { onMute: vi.fn(), onEnd: vi.fn(), onChat: vi.fn() };
  const request = { id: 'request', speaker: 'user' as const, text: 'Make the torches warmer.' };
  const reply = { id: 'reply', speaker: 'assistant' as const, text: 'I can', interim: true, interimFrom: 2 };
  const { rerender } = render(<VoiceLive {...controls} muted={false} status="speaking" turns={[request, reply]} />);
  const transcript = screen.getByRole('log', { name: 'Live voice transcript' });
  const bubbles = within(transcript);
  expect(bubbles.getByText(request.text).closest('[data-speaker]')).toHaveClass(
    'ogm-glass-message',
    'ogm-message-self',
  );
  const agent = bubbles.getByText('Agent:').closest('[data-speaker]');
  expect(agent).toHaveClass('ogm-glass-message', 'ogm-message-agent');
  expect(bubbles.getByText('can')).toHaveClass('ogm-voice-interim');
  expect(agent?.querySelector('.ogm-voice-caret')).toHaveAttribute('aria-hidden', 'true');

  rerender(
    <VoiceLive
      {...controls}
      muted={false}
      status="listening"
      turns={[request, { ...reply, text: 'I can do that.', interim: false }]}
    />,
  );
  expect(agent).toHaveTextContent('I can do that.');
  expect(agent?.querySelector('.ogm-voice-caret')).toBeNull();
});

it('lets people read earlier captions without fading them during a scroll', () => {
  render(
    <VoiceLive
      muted={false}
      status="listening"
      turns={[{ id: 'user-1', speaker: 'user', text: 'Hello' }]}
      onMute={vi.fn()}
      onEnd={vi.fn()}
      onChat={vi.fn()}
    />,
  );
  const transcript = screen.getByRole('log', { name: 'Live voice transcript' });
  Object.defineProperties(transcript, { scrollHeight: { value: 300 }, clientHeight: { value: 100 } });
  fireEvent.scroll(transcript, { target: { scrollTop: 0 } });
  expect(transcript).toHaveAttribute('data-reviewing');

  fireEvent.scroll(transcript, { target: { scrollTop: 200 } });
  expect(transcript).not.toHaveAttribute('data-reviewing');
});

it('folds to the chat when pointing at the game starts, and never ends the call (#4473)', () => {
  const controls = { onMute: vi.fn(), onEnd: vi.fn(), onChat: vi.fn() };
  render(<VoiceLive {...controls} muted={false} status="listening" turns={[]} />);
  expect(controls.onChat).not.toHaveBeenCalled();
  act(() => startPointing(undefined));
  expect(controls.onChat).toHaveBeenCalled();
  expect(controls.onEnd).not.toHaveBeenCalled();
  act(() => clearPointing());
});
