import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ControlDecl } from '@ogm/contracts/browser';
import { HD2D_FOREST_DEFAULTS } from '@gm/sdk/hd2d';
import { afterEach, expect, it, vi } from 'vitest';

import { DevPanelHost } from './DevPanelHost';
import { SAVED_LOOK_SETTLE_MS } from './usePanelCompare';
import { PanelNavigationContext } from './panel-navigation';

const base = { schemaVersion: 1, globals: {}, entities: {} };

function props() {
  return {
    panels: [],
    controls: [],
    doc: base,
    shipped: base,
    selectedIds: [],
    readOnly: false,
    onCommand: vi.fn(),
    onAction: vi.fn(),
    onSave: vi.fn(),
    onRevert: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('edits the runtime lighting on the Visuals rail, compares to the saved still, and reverts to the saved look', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const tick = () => act(() => frame?.(0));
  let finishCapture!: (image: string) => void;
  const captureLook = vi.fn((fresh?: boolean) =>
    fresh
      ? new Promise<string>((resolve) => (finishCapture = resolve))
      : Promise.resolve('data:image/jpeg;base64,saved'),
  );
  const apply = vi.fn();
  const onSave = vi.fn(async () => true);
  const root = document.createElement('div');
  document.body.append(root);
  const doc = { ...HD2D_FOREST_DEFAULTS, focus: { ...HD2D_FOREST_DEFAULTS.focus, mode: 'off' as const } };
  const config = {
    ...props(),
    compareRoot: root,
    captureLook,
    lighting: { report: { doc }, apply, onSave },
  };
  const view = render(<DevPanelHost {...config} />);
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
    const panel = within(screen.getByRole('region', { name: 'Visuals' }));
    await act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_SETTLE_MS));
    expect(panel.getByRole('button', { name: 'Save as default' })).toBeDisabled();

    fireEvent.click(within(panel.getByRole('group', { name: 'HD-2D preset' })).getByRole('button', { name: 'Dusk' }));
    fireEvent.change(panel.getByRole('slider', { name: 'God rays' }), { target: { value: '0.6' } });
    fireEvent.click(panel.getByRole('switch', { name: 'Cloud shadows' }));
    fireEvent.click(within(panel.getByRole('group', { name: 'Pixel finish' })).getByRole('button', { name: 'Crisp' }));
    fireEvent.click(panel.getByRole('button', { name: 'Warm' }));
    tick();
    expect(apply).toHaveBeenCalledOnce();
    const preview = apply.mock.lastCall?.[0];
    expect(preview).toMatchObject({
      focus: { mode: 'depthBands' },
      atmosphere: { pixelArt: { filter: 'nearest', sharp: true } },
      lighting: { ambient: { intensity: 0.34, color: '#ffb36b' }, shafts: { intensity: 0.6 } },
    });
    expect(preview.lighting.clouds === undefined).toBe(doc.lighting.clouds !== undefined);

    fireEvent.click(panel.getByRole('button', { name: 'Split' }));
    expect(within(root).getByRole('slider', { name: 'Drag to compare' })).toHaveAttribute('aria-valuenow', '50');
    expect(within(root).getByText('SAVED')).toBeVisible();
    expect(within(root).getByText('NOW')).toBeVisible();

    fireEvent.change(panel.getByRole('slider', { name: 'God rays' }), { target: { value: '0.7' } });
    await act(async () => fireEvent.click(panel.getByRole('button', { name: 'Save as default' })));
    const saved = apply.mock.lastCall?.[0];
    expect(saved.lighting.shafts.intensity).toBe(0.7);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(captureLook).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
    expect(apply.mock.invocationCallOrder.at(-1)).toBeLessThan(captureLook.mock.invocationCallOrder.at(-1)!);
    expect(panel.getByRole('slider', { name: 'God rays' })).toBeDisabled();
    await act(async () => finishCapture('data:image/jpeg;base64,new-default'));
    expect(within(root).queryByText('SAVED')).not.toBeInTheDocument();

    fireEvent.change(panel.getByRole('slider', { name: 'God rays' }), { target: { value: '0.8' } });
    fireEvent.click(panel.getByRole('button', { name: 'Split' }));
    expect(root.querySelector('.ogm-editor-compare-before')).toHaveAttribute(
      'src',
      'data:image/jpeg;base64,new-default',
    );
    // An unrelated weather report may arrive before the game acknowledges the most recent edits.
    view.rerender(<DevPanelHost {...config} lighting={{ ...config.lighting, report: { doc, weather: 'clear' } }} />);
    expect(panel.getByRole('slider', { name: 'God rays' })).toHaveValue('0.8');
    fireEvent.click(panel.getByRole('button', { name: 'Revert' }));
    tick();
    expect(apply.mock.lastCall?.[0]).toEqual(saved);
    expect(panel.getByRole('button', { name: 'Save as default' })).toBeDisabled();
  } finally {
    root.remove();
  }
});

it('marks the externally owned Map as selected and hides a panel while Map or Chat is open', () => {
  const config = {
    ...props(),
    panels: [
      { id: 'map' as const, controls: [] },
      { id: 'arena' as const, controls: [] },
    ],
  };
  const navigation = { map: vi.fn(), closeMap: vi.fn(), closeChat: vi.fn() };
  const view = (mapOpen: boolean, chatOpen: boolean) => (
    <PanelNavigationContext.Provider value={{ ...navigation, mapOpen, chatOpen }}>
      <DevPanelHost {...config} />
    </PanelNavigationContext.Provider>
  );
  const { rerender } = render(view(false, false));
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  expect(screen.getByRole('region', { name: 'Arena' })).toBeVisible();
  rerender(view(true, false));
  expect(screen.queryByRole('region', { name: 'Arena' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Map' })).toHaveAttribute('aria-pressed', 'true');
  rerender(view(false, false));
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  expect(screen.getByRole('region', { name: 'Arena' })).toBeVisible();
  rerender(view(false, true));
  expect(screen.getByRole('button', { name: 'Map' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByRole('region', { name: 'Arena' })).not.toBeInTheDocument();
  rerender(view(false, false));
  expect(screen.queryByRole('region', { name: 'Arena' })).not.toBeInTheDocument();
});

it.each([false, true])(
  'keeps the declared Arena actions operable in the sheet or short landscape tray (%s)',
  (landscape) => {
    let shortLandscape = landscape;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: shortLandscape })),
    );
    const enemyAi: ControlDecl = {
      id: 'enemy.ai',
      label: 'Enemy AI',
      scope: 'global',
      path: '/globals/enemy.ai',
      widget: { kind: 'toggle' },
      default: true,
    };
    const config = props();
    const host = () => (
      <DevPanelHost
        {...config}
        controls={[enemyAi]}
        panels={[
          {
            id: 'arena',
            controls: [enemyAi.id],
            actions: [
              { id: 'spawn.cave-goblin', label: 'Spawn skirmisher' },
              { id: 'enemy.clear', label: 'Clear all enemies' },
            ],
          },
        ]}
        palette={[{ prefab: 'cave-goblin', label: 'Cave', category: 'enemies', thumbnail: '/cave-goblin.png' }]}
        panelState={{ arena: { visible: true, values: { 'spawn.cave-goblin': 2, 'enemy.clear': 2 } } }}
      />
    );
    const { rerender } = render(host());
    fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
    const region = screen.getByRole('region', { name: 'Arena' });
    const arena = screen.getByRole('group', { name: 'Arena actions' });
    expect(region.contains(arena)).toBe(!landscape);
    expect(Boolean(within(region).queryByRole('button', { name: 'Collapse panel' }))).toBe(!landscape);
    const spawn = within(arena).getByRole('button', { name: 'Cave, Spawn skirmisher, 2 placed' });
    expect(spawn.querySelector('img')).toHaveAttribute('src', '/cave-goblin.png');
    fireEvent.click(spawn);
    fireEvent.click(
      within(arena).getByRole('button', {
        name: landscape ? 'Clear all enemies, 2 placed' : 'Clear 2, Clear all enemies',
      }),
    );
    expect(config.onAction.mock.calls).toEqual([['spawn.cave-goblin'], ['enemy.clear']]);
    fireEvent.click(screen.getByRole('switch', { name: 'Enemy AI' }));
    expect(config.onCommand).toHaveBeenCalledExactlyOnceWith({
      op: 'set',
      control: 'enemy.ai',
      targets: 'global',
      value: false,
    });
    if (!landscape) {
      fireEvent.click(within(region).getByRole('button', { name: 'Collapse panel' }));
      expect(within(region).queryByRole('button', { name: 'Save as default' })).not.toBeInTheDocument();
      shortLandscape = true;
      rerender(host());
      expect(within(region).getByRole('button', { name: 'Save as default' })).toBeVisible();
      expect(within(region).queryByRole('button', { name: 'Collapse panel' })).not.toBeInTheDocument();
    }
  },
);

it.each([false, true])('keeps multiple Arena clear actions distinguishable at the same count (%s)', (landscape) => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: landscape })),
  );
  const config = props();
  render(
    <DevPanelHost
      {...config}
      panels={[
        {
          id: 'arena',
          controls: [],
          actions: [
            { id: 'enemy.clear-goblins', label: 'Clear goblins' },
            { id: 'enemy.clear-skeletons', label: 'Clear skeletons' },
          ],
        },
      ]}
      panelState={{ arena: { visible: true, values: { 'enemy.clear-goblins': 2, 'enemy.clear-skeletons': 2 } } }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  const arena = within(screen.getByRole('group', { name: 'Arena actions' }));
  const goblins = arena.getByRole('button', { name: /Clear goblins/i });
  const skeletons = arena.getByRole('button', { name: /Clear skeletons/i });
  expect(goblins).toHaveTextContent('Clear goblins (2)');
  expect(skeletons).toHaveTextContent('Clear skeletons (2)');
  fireEvent.click(goblins);
  fireEvent.click(skeletons);
  expect(config.onAction.mock.calls).toEqual([['enemy.clear-goblins'], ['enemy.clear-skeletons']]);
});

it('submits declared Visuals defaults together with the edited lighting document', async () => {
  const config = props();
  const runtimeSave = vi.fn(async () => true);
  const control: ControlDecl = {
    id: 'visuals.camera',
    label: 'Camera',
    scope: 'global',
    path: '/globals/visuals.camera',
    widget: { kind: 'slider', min: 0, max: 10 },
    default: 1,
  };
  render(
    <DevPanelHost
      {...config}
      controls={[control]}
      panels={[{ id: 'visuals', controls: [control.id] }]}
      doc={{ ...base, globals: { [control.id]: 2 } }}
      lighting={{ report: { doc: HD2D_FOREST_DEFAULTS }, apply: vi.fn(), onSave: runtimeSave }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
  fireEvent.click(screen.getByRole('button', { name: 'Warm' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save as default' })));
  expect(runtimeSave).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      lighting: expect.objectContaining({ ambient: expect.objectContaining({ color: '#ffb36b' }) }),
    }),
    [expect.objectContaining({ context: expect.objectContaining({ control }) })],
  );
  expect(config.onSave).not.toHaveBeenCalled();
});

it('shares edits between detailed lighting and the Visuals controls', async () => {
  const onClose = vi.fn();
  const onSave = vi.fn(async () => true);
  const lighting = { report: { doc: HD2D_FOREST_DEFAULTS }, apply: vi.fn(), onSave };
  const config = props();
  const { rerender } = render(<DevPanelHost {...config} lighting={lighting} />);
  fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
  const panel = within(screen.getByRole('region', { name: 'Visuals' }));
  fireEvent.change(panel.getByRole('slider', { name: 'God rays' }), { target: { value: '0.64' } });

  rerender(<DevPanelHost {...config} lighting={{ ...lighting, details: { onClose } }} />);
  const details = within(screen.getByRole('dialog', { name: 'Detailed lighting' }));
  expect(details.getByRole('slider', { name: 'Brightness' })).toHaveValue('0.64');
  expect(details.getByRole('button', { name: 'Weather' })).toBeVisible();
  fireEvent.change(details.getByRole('slider', { name: 'Brightness' }), { target: { value: '0.84' } });
  fireEvent.change(details.getByRole('slider', { name: 'Beams' }), { target: { value: '9' } });
  fireEvent.click(details.getByRole('button', { name: 'Close detailed lighting' }));
  expect(onClose).toHaveBeenCalledOnce();
  rerender(<DevPanelHost {...config} lighting={lighting} />);

  expect(panel.getByRole('slider', { name: 'God rays' })).toHaveValue('0.84');
  await act(async () => fireEvent.click(panel.getByRole('button', { name: 'Save as default' })));
  expect(onSave).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      lighting: expect.objectContaining({ shafts: expect.objectContaining({ intensity: 0.84, count: 9 }) }),
    }),
  );
});

it('can compare lighting edits that started in Detailed lighting', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const captureLook = vi.fn(async () => 'data:image/jpeg;base64,saved');
  const lighting = { report: { doc: HD2D_FOREST_DEFAULTS }, apply: vi.fn() };
  const config = { ...props(), compareRoot: root, captureLook };
  const { rerender } = render(<DevPanelHost {...config} lighting={{ ...lighting, details: { onClose: vi.fn() } }} />);
  try {
    const details = within(screen.getByRole('dialog', { name: 'Detailed lighting' }));
    await act(async () => {});
    fireEvent.change(details.getByRole('slider', { name: 'Brightness' }), { target: { value: '0.84' } });
    rerender(<DevPanelHost {...config} lighting={lighting} />);
    fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
    const panel = within(screen.getByRole('region', { name: 'Visuals' }));
    expect(panel.getByRole('slider', { name: 'God rays' })).toHaveValue('0.84');
    fireEvent.click(panel.getByRole('button', { name: 'Split' }));
    expect(within(root).getByText('SAVED')).toBeVisible();
    expect(captureLook).toHaveBeenCalledOnce();
  } finally {
    root.remove();
  }
});
