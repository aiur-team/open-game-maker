import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevPanelHost, SAVED_LOOK_SETTLE_MS } from './DevPanelHost';
import { PanelNavigationContext } from './panel-navigation';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('offers only declared panels and sends their declared actions', () => {
  const action = vi.fn();
  render(
    <DevPanelHost
      panels={[{ id: 'arena', controls: [], actions: [{ id: 'enemy.clear', label: 'Clear all' }] }]}
      controls={[]}
      doc={{ schemaVersion: 1, globals: {}, entities: {} }}
      shipped={{ schemaVersion: 1, globals: {}, entities: {} }}
      selectedIds={[]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={action}
      onRevert={vi.fn()}
      onSave={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Visuals' })).not.toBeInTheDocument();
  expect(screen.getByRole('navigation', { name: 'Editor panels' })).toHaveClass('ogm-glass-pane');
  for (const name of ['Minimize editor panels', 'Arena', 'Chat']) {
    expect(screen.getByRole('button', { name })).toHaveClass('ogm-glass-orb');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  expect(screen.getByRole('button', { name: 'Arena' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Clear all' })).toHaveClass('ogm-glass-button');
  fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  expect(action).toHaveBeenCalledExactlyOnceWith('enemy.clear');
  fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }));
  expect(screen.queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Minimize editor panels' }));
  expect(screen.queryByRole('button', { name: 'Arena' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show editor panels' }));
  expect(screen.getByRole('button', { name: 'Arena' })).toBeVisible();
});

it('hides panels on request and displays restored control values', () => {
  const speed = {
    id: 'hero.speed',
    label: 'Speed',
    scope: 'global' as const,
    path: '/globals/hero.speed',
    widget: { kind: 'slider' as const, min: 0, max: 10 },
    default: 1,
  };
  const props = {
    panels: [{ id: 'tuning' as const, controls: [speed.id] }],
    controls: [speed],
    doc: { schemaVersion: 1, globals: { 'hero.speed': 1 }, entities: {} },
    shipped: { schemaVersion: 1, globals: { 'hero.speed': 1 }, entities: {} },
    selectedIds: [] as string[],
    readOnly: false,
    onCommand: vi.fn(),
    onAction: vi.fn(),
    onRevert: vi.fn(),
    onSave: vi.fn(),
  };
  const view = render(<DevPanelHost {...props} panelState={{ tuning: { visible: false } }} />);
  expect(screen.queryByRole('button', { name: 'Tuning' })).not.toBeInTheDocument();
  view.rerender(<DevPanelHost {...props} panelState={{ tuning: { visible: true, values: { 'hero.speed': 7 } } }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Tuning' }));
  expect(screen.getByRole('slider', { name: 'Speed' })).toHaveValue('7');
  expect(screen.getByText('7')).toBeVisible();
});

it('saves and reverts only changed controls in the selected panel', () => {
  const save = vi.fn();
  const revert = vi.fn();
  const speed = {
    id: 'hero.speed',
    label: 'Speed',
    scope: 'global' as const,
    path: '/globals/hero.speed',
    widget: { kind: 'slider' as const, min: 0, max: 10 },
    default: 1,
  };
  const health = { ...speed, id: 'hero.health', label: 'Health' };
  render(
    <DevPanelHost
      panels={[{ id: 'tuning', controls: [speed.id, health.id] }]}
      controls={[speed, health]}
      doc={{ schemaVersion: 1, globals: { 'hero.speed': 4, 'hero.health': 1 }, entities: {} }}
      shipped={{ schemaVersion: 1, globals: { 'hero.speed': 1, 'hero.health': 1 }, entities: {} }}
      selectedIds={[]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={save}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tuning' }));
  expect(screen.getByLabelText('1 changed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(save).toHaveBeenCalledWith([
    expect.objectContaining({
      context: expect.objectContaining({ control: speed }),
      resets: [expect.objectContaining({ op: 'reset' })],
      baseValues: { 'hero.speed@global': 1 },
    }),
  ]);
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({
      context: expect.objectContaining({ control: speed }),
      resets: [expect.objectContaining({ op: 'reset' })],
      baseValues: { 'hero.speed@global': 1 },
    }),
  ]);
});

it('reverts a selected instance to that instance’s shipped value', () => {
  const command = vi.fn();
  const revert = vi.fn();
  const control = {
    id: 'enemy.fast',
    label: 'Fast',
    scope: 'instance' as const,
    path: '/props/enemy.fast',
    widget: { kind: 'toggle' as const },
    default: false,
  };
  const entity = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'skeleton',
    level: 'crypt',
    origin: 'build' as const,
    props: { 'enemy.fast': true },
  };
  render(
    <DevPanelHost
      panels={[{ id: 'characters', controls: [control.id] }]}
      controls={[control]}
      doc={{ schemaVersion: 1, globals: {}, entities: { [entity.id]: entity } }}
      shipped={{
        schemaVersion: 1,
        globals: {},
        entities: { [entity.id]: { ...entity, props: { 'enemy.fast': false } } },
      }}
      selectedIds={[entity.id]}
      readOnly={false}
      onCommand={command}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Characters' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset Fast' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({ resets: [{ op: 'reset', control: 'enemy.fast', targets: [entity.id] }] }),
  ]);
});

it('keeps distinct shipped values when reverting a prefab group', () => {
  const revert = vi.fn();
  const control = {
    id: 'enemy.speed',
    label: 'Speed',
    scope: 'prefab' as const,
    path: '/props/enemy.speed',
    widget: { kind: 'slider' as const, min: 0, max: 10 },
    default: 1,
  };
  const first = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'skeleton',
    level: 'crypt',
    origin: 'build' as const,
    props: { 'enemy.speed': 4 },
  };
  const second = { ...first, id: 'e_01BX5ZZKBKACTAV9WEVGEMMVS0' };
  render(
    <DevPanelHost
      panels={[{ id: 'characters', controls: [control.id] }]}
      controls={[control]}
      doc={{ schemaVersion: 1, globals: {}, entities: { [first.id]: first, [second.id]: second } }}
      shipped={{
        schemaVersion: 1,
        globals: {},
        entities: {
          [first.id]: { ...first, props: { 'enemy.speed': 1 } },
          [second.id]: { ...second, props: { 'enemy.speed': 2 } },
        },
      }}
      selectedIds={[first.id]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Characters' }));
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({
      resets: [
        { op: 'reset', control: 'enemy.speed', targets: [first.id] },
        { op: 'reset', control: 'enemy.speed', targets: [second.id] },
      ],
    }),
  ]);
});

it('opens the existing map chooser and chat from the rail', () => {
  const map = vi.fn();
  const chat = vi.fn();
  render(
    <PanelNavigationContext.Provider value={{ map, chat, closeMap: vi.fn(), closeChat: vi.fn(), chatOpen: false }}>
      <DevPanelHost
        panels={[{ id: 'map', controls: [] }]}
        controls={[]}
        doc={{ schemaVersion: 1, globals: {}, entities: {} }}
        shipped={{ schemaVersion: 1, globals: {}, entities: {} }}
        selectedIds={[]}
        readOnly={false}
        onCommand={vi.fn()}
        onAction={vi.fn()}
        onRevert={vi.fn()}
        onSave={vi.fn()}
      />
    </PanelNavigationContext.Provider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Map' }));
  expect(map).toHaveBeenCalledOnce();
  expect(screen.queryByRole('region', { name: 'Map' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
  expect(chat).toHaveBeenCalledOnce();
});

it('keeps an empty declared instance group available after reload', () => {
  const revert = vi.fn();
  const control = {
    id: 'enemy.count',
    label: 'Enemies',
    scope: 'prefab' as const,
    path: '/props/enemy.count',
    widget: { kind: 'count' as const, semantics: 'instances' as const, min: 0, max: 10, prefab: 'skeleton' },
    default: 1,
  };
  const entity = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'skeleton',
    level: 'crypt',
    origin: 'build' as const,
    props: {},
  };
  render(
    <DevPanelHost
      panels={[{ id: 'arena', controls: [control.id] }]}
      controls={[control]}
      doc={{ schemaVersion: 1, globals: {}, entities: {} }}
      shipped={{ schemaVersion: 1, globals: {}, entities: { [entity.id]: entity } }}
      selectedIds={[]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({ structural: { controlId: 'enemy.count', prefab: 'skeleton', entityIds: [entity.id] } }),
  ]);
});

it('keeps edits to other instances in the panel badge and footer after selection changes', () => {
  const revert = vi.fn();
  const save = vi.fn();
  const control = {
    id: 'enemy.fast',
    label: 'Fast',
    scope: 'instance' as const,
    path: '/props/enemy.fast',
    widget: { kind: 'toggle' as const },
    default: false,
  };
  const first = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'skeleton',
    level: 'crypt',
    origin: 'build' as const,
    props: { 'enemy.fast': true },
  };
  const second = { ...first, id: 'e_01BX5ZZKBKACTAV9WEVGEMMVS0', prefab: 'goblin', props: { 'enemy.fast': false } };
  const props = {
    panels: [{ id: 'characters' as const, controls: [control.id] }],
    controls: [control],
    doc: { schemaVersion: 1, globals: {}, entities: { [first.id]: first, [second.id]: second } },
    shipped: {
      schemaVersion: 1,
      globals: {},
      entities: { [first.id]: { ...first, props: { 'enemy.fast': false } }, [second.id]: second },
    },
    readOnly: false,
    onCommand: vi.fn(),
    onAction: vi.fn(),
    onRevert: revert,
    onSave: save,
  };
  const view = render(<DevPanelHost {...props} selectedIds={[first.id]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Characters' }));
  view.rerender(<DevPanelHost {...props} selectedIds={[second.id]} />);
  expect(screen.getByLabelText('1 changed')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Reset Fast' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save as default' }));
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  const expected = [expect.objectContaining({ resets: [{ op: 'reset', control: control.id, targets: [first.id] }] })];
  expect(save).toHaveBeenCalledWith(expected);
  expect(revert).toHaveBeenCalledWith(expected);
});

it('retains changed prefab counts when the selected prefab changes', () => {
  const revert = vi.fn();
  const control = {
    id: 'enemy.count',
    label: 'Count',
    scope: 'prefab' as const,
    path: '/props/enemy.count',
    widget: { kind: 'count' as const, min: 0, max: 10, semantics: 'instances' as const },
    default: 0,
  };
  const first = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'skeleton',
    level: 'crypt',
    origin: 'build' as const,
    props: {},
  };
  const second = { ...first, id: 'e_01BX5ZZKBKACTAV9WEVGEMMVS0', prefab: 'goblin' };
  const extra = { ...first, id: 'e_01BX5ZZKBKACTAV9WEVGEMMVS1', origin: 'creator' as const };
  render(
    <DevPanelHost
      panels={[{ id: 'characters', controls: [control.id] }]}
      controls={[control]}
      doc={{ schemaVersion: 1, globals: {}, entities: { [first.id]: first, [second.id]: second, [extra.id]: extra } }}
      shipped={{ schemaVersion: 1, globals: {}, entities: { [first.id]: first, [second.id]: second } }}
      selectedIds={[second.id]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Characters' }));
  expect(screen.getByLabelText('1 changed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({ structural: { controlId: control.id, prefab: 'skeleton', entityIds: [extra.id] } }),
  ]);
});

it('uses the creation baseline when resetting a creator-added entity property', () => {
  const revert = vi.fn();
  const control = {
    id: 'enemy.fast',
    label: 'Fast',
    scope: 'instance' as const,
    path: '/props/enemy.fast',
    widget: { kind: 'toggle' as const },
    default: false,
  };
  const entity = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'skeleton',
    level: 'crypt',
    origin: 'creator' as const,
    props: { 'enemy.fast': false },
  };
  const shipped = { schemaVersion: 1 as const, globals: {}, entities: {} };
  render(
    <DevPanelHost
      panels={[{ id: 'characters', controls: [control.id] }]}
      controls={[control]}
      doc={{ ...shipped, entities: { [entity.id]: entity } }}
      shipped={shipped}
      propertyBaseline={{ ...shipped, entities: { [entity.id]: { ...entity, props: { 'enemy.fast': true } } } }}
      selectedIds={[entity.id]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Characters' }));
  fireEvent.click(screen.getByRole('button', { name: 'Reset Fast' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({
      baseValues: { [`enemy.fast@${entity.id}`]: true },
    }),
  ]);
});

it('offers to revert an explicit override equal to its baseline', () => {
  const revert = vi.fn();
  const control = {
    id: 'hero.speed',
    label: 'Speed',
    scope: 'global' as const,
    path: '/globals/hero.speed',
    widget: { kind: 'slider' as const, min: 0, max: 10 },
    default: 1,
  };
  const doc = { schemaVersion: 1 as const, globals: { 'hero.speed': 1 }, entities: {} };
  render(
    <DevPanelHost
      panels={[{ id: 'tuning', controls: [control.id] }]}
      controls={[control]}
      doc={doc}
      shipped={doc}
      overrideKeys={['hero.speed@global']}
      selectedIds={[]}
      readOnly={false}
      onCommand={vi.fn()}
      onAction={vi.fn()}
      onRevert={revert}
      onSave={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tuning' }));
  expect(screen.getByLabelText('1 changed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({ resets: [expect.objectContaining({ op: 'reset' })] }),
  ]);
});

it('compares scenery depth with the baseline pose while keeping the raw reset value', () => {
  const revert = vi.fn();
  const control = {
    id: 'scenery.depth',
    label: 'Depth',
    scope: 'instance' as const,
    path: '/props/scenery.depth',
    widget: { kind: 'slider' as const, min: 0, max: 10 },
    default: 0,
  };
  const entity = {
    id: 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ',
    prefab: 'scenery:tree',
    level: 'crypt',
    origin: 'build' as const,
    props: { pose: { position: [0, 0, 3] } },
  };
  const base = { schemaVersion: 1 as const, globals: {}, entities: { [entity.id]: entity } };
  const props = {
    panels: [{ id: 'visuals' as const, controls: [control.id] }],
    controls: [control],
    shipped: base,
    selectedIds: [entity.id],
    readOnly: false,
    onCommand: vi.fn(),
    onAction: vi.fn(),
    onRevert: revert,
    onSave: vi.fn(),
  };
  const { rerender } = render(<DevPanelHost {...props} doc={base} />);
  fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
  expect(screen.queryByLabelText('1 changed')).not.toBeInTheDocument();
  rerender(
    <DevPanelHost
      {...props}
      doc={{
        ...base,
        entities: {
          [entity.id]: {
            ...entity,
            props: { ...entity.props, 'scenery.depth': 5 },
          },
        },
      }}
    />,
  );
  expect(screen.getByLabelText('1 changed')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledWith([
    expect.objectContaining({ baseValues: { [`scenery.depth@${entity.id}`]: undefined } }),
  ]);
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
  function setup(captureLook: () => Promise<string | undefined>) {
    const root = document.createElement('div');
    root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 800 });
    document.body.append(root);
    const props = {
      panels: [{ id: 'visuals' as const, controls: [grade.id] }],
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
    const view = render(<DevPanelHost {...props} doc={shipped} />);
    fireEvent.click(screen.getByRole('button', { name: 'Visuals' }));
    return { root, rerender: (doc: typeof shipped) => view.rerender(<DevPanelHost {...props} doc={doc} />) };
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
    const before = root.querySelector<HTMLImageElement>('.dev-compare-before');
    expect(before?.getAttribute('src')).toBe('data:image/jpeg;base64,saved');
    expect(before?.style.clipPath).toBe('inset(0 calc(100% - 200px) 0 0)');
    const handle = screen.getByRole('slider', { name: 'Drag to compare' });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(handle).toHaveAttribute('aria-valuenow', '60');
    expect(before?.style.clipPath).toBe('inset(0 calc(100% - 240px) 0 0)');

    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    expect(root.querySelector('.dev-compare')).toBeNull();
    // Reverting leaves nothing to compare, so the toggle and the split go away.
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    rerender(shipped);
    expect(root.querySelector('.dev-compare')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
  });

  it('never keeps a still that resolves after a change, so the saved side cannot show unsaved values', async () => {
    vi.useFakeTimers();
    let resolve!: (image: string) => void;
    const capture = vi.fn(() => new Promise<string | undefined>((done) => (resolve = done)));
    const { rerender } = setup(capture);
    await act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_SETTLE_MS));
    rerender(changed);
    await act(async () => resolve('data:image/jpeg;base64,late'));
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
  });

  it('drops the old still after a save or revert until a new one is taken', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    const { rerender } = setup(capture);
    await settle();
    rerender(changed);
    expect(screen.getByRole('group', { name: 'Compare' })).toBeVisible();
    rerender(shipped);
    rerender(changed);
    expect(screen.queryByRole('group', { name: 'Compare' })).not.toBeInTheDocument();
  });

  it('waits for the saved values to settle before taking the still', async () => {
    vi.useFakeTimers();
    const capture = vi.fn().mockResolvedValue('data:image/jpeg;base64,saved');
    setup(capture);
    await act(() => vi.advanceTimersByTimeAsync(SAVED_LOOK_SETTLE_MS - 1));
    expect(capture).not.toHaveBeenCalled();
  });
});

it('closes the active arena when collapsed, hidden by the game, or made read-only', () => {
  const close = vi.fn();
  const arena = {
    selected: 'slime',
    layout: [],
    active: true,
    playing: false,
    pending: 0,
    available: true,
    recoveryRequired: false,
    select: vi.fn(),
    remove: vi.fn(),
    play: vi.fn(),
    reset: vi.fn(),
    close,
    place: vi.fn(),
  };
  const props = {
    panels: [{ id: 'arena' as const, controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    controls: [],
    doc: { schemaVersion: 1, globals: {}, entities: {} },
    shipped: { schemaVersion: 1, globals: {}, entities: {} },
    selectedIds: [],
    readOnly: false,
    onCommand: vi.fn(),
    onAction: vi.fn(),
    onRevert: vi.fn(),
    onSave: vi.fn(),
    arena,
  };
  const view = render(<DevPanelHost {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  expect(screen.getByRole('button', { name: 'Slime' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }));
  expect(close).toHaveBeenCalledExactlyOnceWith();
  expect(screen.queryByRole('button', { name: 'Slime' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
  expect(close).toHaveBeenCalledExactlyOnceWith();
  close.mockClear();
  view.rerender(<DevPanelHost {...props} panelState={{ arena: { visible: false } }} />);
  expect(close).toHaveBeenCalled();
  close.mockClear();
  view.rerender(<DevPanelHost {...props} readOnly />);
  expect(close).toHaveBeenCalled();
  close.mockClear();
  view.rerender(<DevPanelHost {...props} readOnly arena={{ ...arena, recoveryRequired: true }} />);
  expect(close).not.toHaveBeenCalled();
});
