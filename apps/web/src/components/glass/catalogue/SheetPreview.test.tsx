import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SheetPreview } from './SheetPreview';

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState({}, '', '/');
});

it('draws the requested sheet frame in capture mode', async () => {
  window.history.replaceState({}, '', '/?capture');
  render(
    <SheetPreview source="/sheet.png" title="Walk" columns={3} rows={1} frames={3} fps={2} frameIndices={[2, 0, 1]} />,
  );
  const target = window as typeof window & { __frame: (seconds: number) => Promise<void> };
  await act(async () => target.__frame(1));
  expect(screen.getByRole('img', { name: 'Walk' })).toHaveStyle({ backgroundPosition: '50% 0%' });
});
it('plays sheet frames and opens a screenshot in a lightbox', () => {
  vi.useFakeTimers();
  render(
    <SheetPreview
      source="/sheet.png"
      title="Flame"
      columns={2}
      rows={1}
      frames={2}
      fps={2}
      screenshots={['/still.png']}
    />,
  );
  const frame = screen.getByRole('img', { name: 'Flame' });
  expect(frame).toHaveStyle({ backgroundPosition: '0% 0%' });
  act(() => vi.advanceTimersByTime(500));
  expect(frame).toHaveStyle({ backgroundPosition: '100% 0%' });
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  act(() => vi.advanceTimersByTime(500));
  expect(frame).toHaveStyle({ backgroundPosition: '100% 0%' });
  fireEvent.click(screen.getByRole('button', { name: 'Open screenshot 1' }));
  expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'Flame' })).toBeVisible();
});

it('plays the card frame sequence rather than assuming consecutive frames', () => {
  vi.useFakeTimers();
  render(
    <SheetPreview source="/sheet.png" title="Walk" columns={3} rows={1} frames={3} fps={2} frameIndices={[2, 0, 2]} />,
  );
  const frame = screen.getByRole('img', { name: 'Walk' });
  expect(frame).toHaveStyle({ backgroundPosition: '100% 0%' });
  act(() => vi.advanceTimersByTime(500));
  expect(frame).toHaveStyle({ backgroundPosition: '0% 0%' });
});

it('crops frame spacing and margins when playing a sheet', () => {
  vi.useFakeTimers();
  render(
    <SheetPreview
      source="/sheet.png"
      title="Padded"
      columns={2}
      rows={1}
      frames={2}
      fps={2}
      frameWidth={10}
      frameHeight={10}
      spacing={2}
      margin={2}
    />,
  );
  const frame = screen.getByRole('img', { name: 'Padded' });
  expect(frame).toHaveStyle({ backgroundSize: '260% 140%', backgroundPosition: '12.5% 50%' });
  act(() => vi.advanceTimersByTime(500));
  expect(frame).toHaveStyle({ backgroundPosition: '87.5% 50%' });
});
