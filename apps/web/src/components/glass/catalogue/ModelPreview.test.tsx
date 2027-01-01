import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelPreview } from './ModelPreview';

const calls = vi.hoisted(() => ({
  load: vi.fn().mockResolvedValue(undefined),
  render: vi.fn(),
  setRotation: vi.fn(),
  setZoom: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('./animation-stage', () => ({
  AnimationStage: class {
    load = calls.load;
    render = calls.render;
    setRotation = calls.setRotation;
    setZoom = calls.setZoom;
    dispose = calls.dispose;
  },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('turns a model, lets the user stop it and disposes its renderer', async () => {
  let callback: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (next: FrameRequestCallback) => {
    callback = next;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const view = render(<ModelPreview source="/knight.glb" title="Knight" />);
  expect(calls.load).toHaveBeenCalledWith('/knight.glb');
  act(() => {
    callback(1000);
    callback(2000);
  });
  expect(calls.setRotation).toHaveBeenLastCalledWith(0.3);
  expect(calls.render).toHaveBeenLastCalledWith(1, true);
  fireEvent.click(await screen.findByRole('button', { name: 'Turntable on' }));
  act(() => callback(3000));
  expect(calls.setRotation).toHaveBeenLastCalledWith(0.3);
  expect(calls.render).toHaveBeenLastCalledWith(2, true);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  expect(calls.setZoom).toHaveBeenCalledWith(1.5);
  view.unmount();
  expect(calls.dispose).toHaveBeenCalledOnce();
});

it('opens the selected related model', () => {
  const select = vi.fn();
  render(
    <ModelPreview
      source="/knight.glb"
      title="Knight"
      related={[{ id: 'mage', title: 'Mage', image: '/mage.png' }]}
      onSelect={select}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mage' }));
  expect(select).toHaveBeenCalledWith('mage');
});

it('loads a compatible idle animation onto the selected model', () => {
  render(<ModelPreview source="/knight.glb" title="Knight" idle={{ source: '/idle.glb', name: 'Idle_A' }} />);
  expect(calls.load).toHaveBeenCalledWith('/idle.glb', 'Idle_A', '/knight.glb');
});

it('falls back to the model when the idle library is incompatible', async () => {
  calls.load.mockRejectedValueOnce(new Error('incompatible')).mockResolvedValue(undefined);
  render(<ModelPreview source="/knight.glb" title="Knight" idle={{ source: '/idle.glb', name: 'Idle_A' }} />);
  await waitFor(() => expect(calls.load).toHaveBeenCalledWith('/knight.glb'));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not start the fallback model after the preview is removed', async () => {
  let rejectLoad!: (reason: Error) => void;
  calls.load.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        rejectLoad = reject;
      }),
  );
  const view = render(
    <ModelPreview source="/knight.glb" title="Knight" idle={{ source: '/idle.glb', name: 'Idle_A' }} />,
  );
  view.unmount();
  await act(async () => {
    rejectLoad(new Error('incompatible'));
  });
  expect(calls.load).toHaveBeenCalledTimes(1);
});

it('shows the picture of a big model at once and loads the model only when asked', async () => {
  render(<ModelPreview source="/tree.glb" title="Tree" poster="/tree.webp" format="glb" bytes={285_000_000} />);
  expect(screen.getByRole('img', { name: 'Tree' })).toHaveAttribute('src', '/tree.webp');
  expect(calls.load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '3D · 285 MB' }));
  expect(calls.load).toHaveBeenCalledWith('/tree.glb');
  await waitFor(() => expect(screen.queryByRole('img', { name: 'Tree' })).toBeNull());
});

it('keeps the picture of a model it cannot show', async () => {
  const { rerender } = render(<ModelPreview source="/a" title="Tree" poster="/tree.webp" format="blend" bytes={10} />);
  expect(screen.queryByRole('button', { name: /3D/ })).toBeNull();
  calls.load.mockRejectedValueOnce(new Error('broken'));
  rerender(<ModelPreview source="/b" title="Tree" poster="/tree.webp" format="glb" bytes={10} />);
  await waitFor(() => expect(calls.load).toHaveBeenCalledWith('/b'));
  await act(async () => {});
  expect(screen.getByRole('img', { name: 'Tree' })).toBeVisible();
  expect(screen.queryByText('Preview unavailable')).toBeNull();
});
