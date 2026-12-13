import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DevPanelHost } from './DevPanelHost';
import { PanelNavigationContext } from './panel-navigation';
import { captureSavedLook } from './saved-look';
import { SAVED_LOOK_SETTLE_MS, type Capture } from './usePanelCompare';

const roots: HTMLElement[] = [];
afterEach(() => {
  cleanup();
  for (const root of roots.splice(0)) root.remove();
  vi.useRealTimers();
});

describe('before/after split', () => {
  const grade = {
    id: 'visuals.grade',
    label: 'God rays',
    scope: 'global' as const,
    path: '/globals/visuals.grade',
    widget: { kind: 'slider' as const, min: 0, max: 1 },
    default: 0,
  };
  const shipped = { schemaVersion: 1, globals: { 'visuals.grade': 0 }, entities: {} };
  const changed = { schemaVersion: 1, globals: { 'visuals.grade': 0.6 }, entities: {} };
  function setup(captureLook: () => Promise<string | undefined>, category: 'visuals' | 'tuning' = 'visuals') {
    const root = document.createElement('div');
    root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 800 });
    document.body.append(root);
    roots.push(root);
    const props = {
      panels: [{ id: category, controls: [grade.id] }],
      controls: [grade],
      shipped,
      selectedIds: [] as string[],
      readOnly: false,
      onCommand: vi.fn(),
      onAction: vi.fn(),
      onRevert: vi.fn(),
      onSave: vi.fn(),
      captureLook,
      compareRoot: root,
    };
    const navigation = { map: vi.fn(), closeMap: vi.fn(), closeChat: vi.fn(), mapOpen: false };
    const panel = (doc: typeof shipped, chatOpen: boolean) => (
      <PanelNavigationContext.Provider value={{ ...navigation, chatOpen }}>
        <DevPanelHost {...props} doc={doc} />
      </PanelNavigationContext.Provider>
    );
    const view = render(panel(shipped, false));
    fireEvent.click(screen.getByRole('button', { name: category === 'visuals' ? 'Visuals' : 'Tuning' }));
    return { root, rerender: (doc: typeof shipped, chatOpen = false) => view.rerender(panel(doc, chatOpen)) };
  }
  function setupLighting(captureLook: (fresh?: boolean, signal?: AbortSignal) => Promise<string | undefined>) {
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    const apply = vi.fn();
    const lightingDoc = {
      version: 1 as const,
      lighting: {
        ambient: { color: '#ffffff', intensity: 1 },
        shafts: { direction: 1, color: '#ffffff', intensity: 0.2, count: 5, cycle: 8, chance: 0.8 },
      },
      focus: { mode: 'depthBands' as const, target: 'player', smoothing: 0.15, strength: 0.6, range: 0.25 },
      atmosphere: {},
      particles: { emitters: [], wind: { direction: [1, 0, 0] as [number, number, number], strength: 1, seed: 1 } },
    };
    const panel = (doc: typeof lightingDoc) => (
      <DevPanelHost
        panels={[]}
        controls={[]}
        doc={shipped}
        shipped={shipped}
        selectedIds={[]}
        readOnly={false}
        lighting={{ report: { doc }, apply, onSave: async () => true }}
        onCommand={vi.fn()}
        onAction={vi.fn()}
        onRevert={vi.fn()}
        onSave={vi.fn()}
        compareRoot={root}
        captureLook={captureLook}
      />
    );
    const view = render(panel(lightingDoc));
    fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
    return {
      root,
      apply,
      changeScene: (intensity: number) =>
        view.rerender(
          panel({
            ...lightingDoc,
            lighting: { ...lightingDoc.lighting, shafts: { ...lightingDoc.lighting.shafts, intensity } },
          }),
        ),
    };
  }
  const settle = () => act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_SETTLE_MS));

  it('shows the saved look left of a draggable divider and the live game right of it', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    const { root, rerender } = setup(capture);
    // No unsaved change: nothing to compare yet, but the saved look is captured once it has settled.
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
    await settle();
    expect(capture).toHaveBeenCalledOnce();
    rerender(changed);
    expect(screen.getByLabelText('1 changed')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    const before = root.querySelector<HTMLImageElement>('.ogm-editor-compare-before');
    expect(before?.getAttribute('src')).toBe('data:image/jpeg;base64,saved');
    expect(before?.style.clipPath).toBe('inset(0 calc(100% - 200px) 0 0)');
    const handle = screen.getByRole('slider', { name: 'Drag to compare' });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(handle).toHaveAttribute('aria-valuenow', '60');
    expect(before?.style.clipPath).toBe('inset(0 calc(100% - 240px) 0 0)');

    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    expect(root.querySelector('.ogm-editor-compare')).toBeNull();
    // Reverting leaves nothing to compare, so the toggle and the split go away.
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    rerender(shipped);
    expect(root.querySelector('.ogm-editor-compare')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
  });

  it('starts capturing when Visuals opens and retains the saved frame through an immediate edit', async () => {
    vi.useFakeTimers();
    let resolve!: (image: string) => void;
    const capture = vi.fn(() => new Promise<string | undefined>((done) => (resolve = done)));
    const { root, rerender } = setup(capture);
    expect(capture).toHaveBeenCalledOnce();
    rerender(changed);
    await act(async () => resolve('data:image/jpeg;base64,saved'));
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute('src', 'data:image/jpeg;base64,saved');
  });

  it('retries a missing first still while Visuals is unchanged', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue('data:image/jpeg;base64,saved');
    const { root, rerender } = setup(capture);
    await act(async () => undefined);

    await act(() => vi.runOnlyPendingTimersAsync());
    expect(capture).toHaveBeenCalledTimes(2);
    rerender(changed);
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute('src', 'data:image/jpeg;base64,saved');
  });

  it('cancels a pending retry when the creator edits the scene', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValue(undefined);
    const { rerender } = setup(capture);
    await act(async () => undefined);

    rerender(changed);
    await act(() => vi.runOnlyPendingTimersAsync());
    expect(capture).toHaveBeenCalledOnce();
  });

  it('retries an empty capture when Visuals was reopened before the reply', async () => {
    vi.useFakeTimers();
    let resolve!: (image?: string) => void;
    const capture = vi.fn(() => new Promise<string | undefined>((done) => (resolve = done)));
    const { root, rerender } = setup(capture);
    const visuals = screen.getByRole('button', { name: 'Visuals' });
    fireEvent.click(visuals);
    fireEvent.click(visuals);
    expect(capture).toHaveBeenCalledOnce();

    await act(async () => resolve());
    await act(() => vi.runOnlyPendingTimersAsync());
    expect(capture).toHaveBeenCalledTimes(2);
    rerender(changed);
    await act(async () => resolve('data:image/jpeg;base64,saved'));
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute('src', 'data:image/jpeg;base64,saved');
  });

  it('keeps the divider above a bottom-right Visuals panel in a compact window', async () => {
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    const { root, rerender } = setup(capture);
    root.getBoundingClientRect = () => DOMRect.fromRect({ y: 70, width: 760, height: 530 });
    const panel = screen.getByRole('region', { name: 'Visuals' });
    panel.getBoundingClientRect = () => DOMRect.fromRect({ x: 340, y: 245, width: 420, height: 355 });
    await act(async () => undefined);
    rerender(changed);
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));

    const handle = screen.getByRole('slider', { name: 'Drag to compare' });
    expect(handle).toHaveStyle({ top: '87.5px' });
    fireEvent.keyDown(handle, { key: 'End' });
    expect(handle).toHaveStyle({ left: '760px', top: '87.5px' });
  });

  it('keeps the saved Visuals frame across a trip to Chat', async () => {
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    const { rerender } = setup(capture);
    await act(async () => undefined);
    rerender(changed);
    expect(screen.getByRole('group', { name: 'Compare' })).toBeVisible();
    rerender(changed, true);
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
    rerender(changed);
    expect(screen.getByRole('group', { name: 'Compare' })).toBeVisible();
    expect(capture).toHaveBeenCalledOnce();
  });

  it('keeps the comparison available for declared Tuning controls', async () => {
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    const { rerender } = setup(capture, 'tuning');
    await act(async () => undefined);
    rerender(changed);
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(screen.getByRole('slider', { name: 'Drag to compare' })).toBeVisible();
  });

  it('keeps the saved still when the creator reverts and edits again immediately', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    const { rerender } = setup(capture);
    await settle();
    rerender(changed);
    expect(screen.getByRole('group', { name: 'Compare' })).toBeVisible();
    rerender(shipped);
    rerender(changed);
    expect(screen.getByRole('group', { name: 'Compare' })).toBeVisible();
    expect(capture).toHaveBeenCalledOnce();
  });

  it('waits for the saved values to settle before taking the still', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue('data:image/jpeg;base64,saved');
    const { rerender } = setup(capture);
    await act(async () => {});
    expect(capture).toHaveBeenCalledOnce();
    rerender(changed);
    rerender(shipped);
    await act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_SETTLE_MS - 1));
    expect(capture).toHaveBeenCalledOnce();
    await settle();
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('compares against the newly saved look after an immediate second edit', async () => {
    let finishCapture!: (image: string | undefined) => void;
    const fresh = new Promise<string | undefined>((resolve) => (finishCapture = resolve));
    const captureLook = vi.fn((current?: boolean) => (current ? fresh : Promise.resolve('data:image/jpeg;base64,old')));
    const { root, apply } = setupLighting(captureLook);
    await act(async () => undefined);
    const slider = screen.getByRole('slider', { name: 'God rays' });
    fireEvent.change(slider, { target: { value: '0.6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
    await act(async () => undefined);
    expect(apply.mock.lastCall?.[0].lighting.shafts.intensity).toBe(0.6);
    expect(captureLook).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
    expect(slider).toBeDisabled();

    await act(async () => finishCapture('data:image/jpeg;base64,new'));
    expect(slider).toBeEnabled();
    fireEvent.change(slider, { target: { value: '0.8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute('src', 'data:image/jpeg;base64,new');
  });

  it('captures a new scene instead of labelling the prior scene saved', async () => {
    const old = 'data:image/jpeg;base64,old';
    const current = 'data:image/jpeg;base64,current';
    const captureLook = vi.fn(async (fresh?: boolean) => (fresh ? current : old));
    const { root, changeScene } = setupLighting(captureLook);
    await act(async () => undefined);

    changeScene(0.4);
    await act(async () => undefined);
    expect(captureLook).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));

    fireEvent.change(screen.getByRole('slider', { name: 'God rays' }), { target: { value: '0.6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute('src', current);
  });

  it('drops a fresh scene still when an edit overtakes the capture', async () => {
    let finishCapture!: (image: string) => void;
    const pending = new Promise<string>((resolve) => (finishCapture = resolve));
    const captureLook = vi.fn<Capture>((fresh) => (fresh ? pending : Promise.resolve('data:image/jpeg;base64,old')));
    const { changeScene } = setupLighting(captureLook);
    await act(async () => undefined);

    changeScene(0.4);
    const signal = captureLook.mock.lastCall?.[1];
    expect(signal).toBeInstanceOf(AbortSignal);
    fireEvent.change(screen.getByRole('slider', { name: 'God rays' }), { target: { value: '0.6' } });
    expect(signal?.aborted).toBe(true);
    await act(async () => finishCapture('data:image/jpeg;base64,edited'));
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
  });

  it('waits for a new ring sample before accepting another edit on older games', async () => {
    vi.useFakeTimers();
    const capture = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ image: 'data:image/jpeg;base64,old', capturedAt: 100 })
      .mockResolvedValueOnce({ image: 'data:image/jpeg;base64,old', capturedAt: 100 })
      .mockResolvedValueOnce({ image: 'data:image/jpeg;base64,new', capturedAt: 5_100 });
    const captureLook = (fresh?: boolean, signal?: AbortSignal) =>
      fresh ? captureSavedLook(capture, () => !signal?.aborted) : Promise.resolve('data:image/jpeg;base64,old');
    const { root } = setupLighting(captureLook);
    await act(async () => undefined);
    const slider = screen.getByRole('slider', { name: 'God rays' });
    fireEvent.change(slider, { target: { value: '0.6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
    await act(async () => undefined);
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(slider).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(slider).toBeEnabled();
    fireEvent.change(slider, { target: { value: '0.8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute('src', 'data:image/jpeg;base64,new');
  });
});
