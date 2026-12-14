import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { EditorChrome } from './EditorChrome';
import * as navigation from './asset-picker-navigation';
import type { ControlContext } from './Inspector';
import type { EditorSessionState } from './session';

vi.mock('./EditorAssetPicker', () => ({
  EditorAssetPicker: ({
    context,
    onAdd,
    onSwap,
    addDisabled,
  }: {
    context: ControlContext;
    onAdd(): void;
    onSwap(value: unknown): void;
    addDisabled?: boolean;
  }) => (
    <section aria-label="Restored picker">
      <output>{JSON.stringify({ value: context.value, targets: context.targets })}</output>
      <button disabled={addDisabled} onClick={onAdd}>
        Add from the catalogue
      </button>
      <button onClick={() => onSwap({ id: 't1:pack/track@1' })}>Swap</button>
    </section>
  ),
}));
vi.mock('./DevPanelHost', () => ({
  DevPanelHost: () => (
    <div data-testid="dev-panel">
      <input aria-label="Draft tuning" defaultValue="initial" />
    </div>
  ),
}));

afterEach(cleanup);

it('hides editor portals while preserving their state during catalogue browsing', () => {
  const doc = { schemaVersion: 1, globals: {}, entities: {} };
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    editorPanels: [{ id: 'tuning' }],
  } as unknown as GameManifest;
  const session = {
    doc,
    selection: [],
    readOnly: false,
    saved: 'saved',
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const props = {
    gameId: 'game',
    manifest,
    session,
    defaults: doc,
    onCommand: vi.fn(),
    onTool: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onInstanceCount: vi.fn(),
    onPanelAction: vi.fn(),
    onPanelRevert: vi.fn(),
    onPanelSave: vi.fn(),
  };
  const view = render(
    <>
      <div id="studio-editor-tools" />
      <EditorChrome {...props} />
    </>,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Draft tuning' }), { target: { value: 'unsaved' } });
  view.rerender(
    <>
      <div id="studio-editor-tools" />
      <EditorChrome {...props} suspendEditorPortals />
    </>,
  );
  expect(screen.getByTestId('dev-panel')).not.toBeVisible();
  expect(document.querySelector('#studio-editor-tools .editor-tools')).not.toBeVisible();
  view.rerender(
    <>
      <div id="studio-editor-tools" />
      <EditorChrome {...props} />
    </>,
  );
  expect(screen.getByRole('textbox', { name: 'Draft tuning' })).toHaveValue('unsaved');
});

it('reopens the returned asset slot with its latest saved value and targets', () => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'scene.music',
        label: 'Music',
        scope: 'global',
        path: '/globals/scene.music',
        widget: { kind: 'asset', assetKind: 'music' },
        default: { id: 't3:game/default' },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: { schemaVersion: 1, globals: { 'scene.music': { id: 't1:pack/current@1' } }, entities: {} },
    selection: [],
    readOnly: false,
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const onCommand = vi.fn();
  const onAssetSlotRestored = vi.fn();
  const returned = { requestedAssetSlot: { controlId: 'scene.music' }, onAssetSlotRestored };
  const view = render(
    <EditorChrome
      gameId="game"
      manifest={manifest}
      session={session}
      onCommand={onCommand}
      onTool={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onInstanceCount={vi.fn()}
      {...returned}
    />,
  );
  expect(screen.getByRole('region', { name: 'Restored picker' })).toHaveTextContent(
    '{"value":{"id":"t1:pack/current@1"},"targets":"global"}',
  );
  expect(onAssetSlotRestored).toHaveBeenCalledOnce();
  view.rerender(
    <EditorChrome
      gameId="game"
      manifest={manifest}
      session={{ ...session, selection: [] }}
      onCommand={onCommand}
      onTool={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onInstanceCount={vi.fn()}
      {...returned}
    />,
  );
  expect(onAssetSlotRestored).toHaveBeenCalledOnce();
  view.rerender(
    <EditorChrome
      gameId="game"
      manifest={manifest}
      session={{ ...session, doc: { ...session.doc, globals: { 'scene.music': { id: 't1:pack/new-current@1' } } } }}
      onCommand={onCommand}
      onTool={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onInstanceCount={vi.fn()}
      {...returned}
    />,
  );
  expect(screen.getByRole('region', { name: 'Restored picker' })).toHaveTextContent('t1:pack/new-current@1');
  fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
  expect(onCommand).toHaveBeenCalledWith({
    op: 'set',
    control: 'scene.music',
    targets: 'global',
    value: { id: 't1:pack/track@1' },
  });
});

it('keeps the originally opened entity if the canvas selection changes before adding', () => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'hero.attack',
        label: 'Attack',
        scope: 'instance',
        path: '/props/hero.attack',
        widget: { kind: 'asset', assetKind: 'animation' },
        default: { id: 't3:game/hero', clip: 'idle' },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: {
      schemaVersion: 1,
      globals: {},
      entities: {
        a: { id: 'a', prefab: 'knight', level: 'main', origin: 'creator', props: {} },
        b: { id: 'b', prefab: 'knight', level: 'main', origin: 'creator', props: {} },
      },
    },
    selection: ['missing', 'a'],
    readOnly: false,
    saved: 'saved',
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const url = vi.spyOn(navigation, 'editorAssetCatalogueUrl').mockReturnValue('#asset-picker-test');
  const navigate = vi.fn();
  const props = {
    gameId: 'game',
    manifest,
    onCommand: vi.fn(),
    onTool: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onInstanceCount: vi.fn(),
    onCatalogueNavigate: navigate,
  };
  const view = render(<EditorChrome {...props} session={session} />);
  fireEvent.click(screen.getByRole('button', { name: 'Attack' }));
  view.rerender(<EditorChrome {...props} session={{ ...session, selection: ['b'] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
  expect(url).toHaveBeenCalledWith('game', expect.objectContaining({ targets: ['a'] }), 'a', expect.any(String));
  expect(navigate).toHaveBeenCalledWith('#asset-picker-test');
  url.mockRestore();
});

it('does not leave the editor for the catalogue while design changes are unsaved', () => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'scene.music',
        label: 'Music',
        scope: 'global',
        path: '/globals/scene.music',
        widget: { kind: 'asset', assetKind: 'music' },
        default: { id: 't3:game/default' },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: { schemaVersion: 1, globals: {}, entities: {} },
    selection: [],
    readOnly: false,
    saved: 'saving',
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const props = {
    gameId: 'game',
    manifest,
    onCommand: vi.fn(),
    onTool: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onInstanceCount: vi.fn(),
  };
  const view = render(<EditorChrome {...props} session={session} />);
  fireEvent.click(screen.getByRole('button', { name: 'Music' }));
  expect(screen.getByRole('button', { name: 'Add from the catalogue' })).toBeDisabled();
  view.rerender(<EditorChrome {...props} session={{ ...session, saved: 'saved' }} />);
  expect(screen.getByRole('button', { name: 'Add from the catalogue' })).toBeEnabled();
});

it('restores focus after a catalogue round trip and closes if the editor loses its write lease', () => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'scene.music',
        label: 'Music',
        scope: 'global',
        path: '/globals/scene.music',
        widget: { kind: 'asset', assetKind: 'music' },
        default: { id: 't3:game/default' },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: {
      schemaVersion: 1,
      globals: {},
      entities: { hero: { id: 'hero', prefab: 'knight', level: 'main', origin: 'creator', props: {} } },
    },
    selection: ['hero'],
    readOnly: false,
    saved: 'saved',
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const onCommand = vi.fn();
  const props = {
    gameId: 'game',
    manifest,
    onCommand,
    onTool: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onInstanceCount: vi.fn(),
  };
  const view = render(<EditorChrome {...props} session={session} />);
  const opener = screen.getByRole('button', { name: 'Music' });
  fireEvent.click(opener);
  view.rerender(<EditorChrome {...props} session={session} suspendEditorPortals />);
  screen.getByRole('checkbox', { name: 'Snap' }).focus();
  view.rerender(<EditorChrome {...props} session={session} requestedAssetSlot={{ controlId: 'scene.music' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Back to the editor' }));
  expect(opener).toHaveFocus();

  fireEvent.click(opener);
  expect(screen.getByRole('region', { name: 'Restored picker' })).toBeVisible();
  view.rerender(<EditorChrome {...props} session={session} suspendEditorPortals />);
  view.rerender(<EditorChrome {...props} session={{ ...session, readOnly: true }} suspendEditorPortals />);
  view.rerender(<EditorChrome {...props} session={{ ...session, readOnly: true }} />);
  expect(screen.queryByRole('region', { name: 'Restored picker' })).toBeNull();
  view.rerender(<EditorChrome {...props} session={session} />);
  expect(screen.queryByRole('region', { name: 'Restored picker' })).toBeNull();
  expect(onCommand).not.toHaveBeenCalled();
});

it('restores an instance slot against the current entity and highlights it', () => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'hero.attack',
        label: 'Attack',
        scope: 'instance',
        path: '/props/hero.attack',
        widget: { kind: 'asset', assetKind: 'animation' },
        default: { id: 't3:game/hero', clip: 'idle' },
      },
    ],
  } as unknown as GameManifest;
  const setSelection = vi.fn();
  const session = {
    doc: {
      schemaVersion: 1,
      globals: {},
      entities: {
        hero: {
          id: 'hero',
          prefab: 'knight',
          level: 'main',
          origin: 'creator',
          props: { 'hero.attack': { id: 't3:game/hero', clip: 'swing' } },
        },
      },
    },
    selection: [],
    readOnly: false,
    tool: 'select',
    canUndo: false,
    canRedo: false,
    setSelection,
  } as unknown as EditorSessionState;
  const onSelection = vi.fn();
  const onCommand = vi.fn();
  const returned = { requestedAssetSlot: { controlId: 'hero.attack', entityId: 'hero' }, onAssetSlotRestored: vi.fn() };
  render(
    <EditorChrome
      gameId="game"
      manifest={manifest}
      session={session}
      onCommand={onCommand}
      onSelection={onSelection}
      onTool={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onInstanceCount={vi.fn()}
      {...returned}
    />,
  );
  expect(screen.getByRole('region', { name: 'Restored picker' })).toHaveTextContent(
    '{"value":{"id":"t3:game/hero","clip":"swing"},"targets":["hero"]}',
  );
  expect(setSelection).toHaveBeenCalledWith(['hero']);
  expect(onSelection).toHaveBeenCalledWith(['hero']);
});

it('does not reopen a picker for an unknown control or a read-only session', () => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'scene.music',
        label: 'Music',
        scope: 'global',
        path: '/globals/scene.music',
        widget: { kind: 'asset', assetKind: 'music' },
        default: { id: 't3:game/default' },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: { schemaVersion: 1, globals: {}, entities: {} },
    selection: [],
    readOnly: true,
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const restored = vi.fn();
  const props = {
    gameId: 'game',
    manifest,
    session,
    onCommand: vi.fn(),
    onTool: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onDelete: vi.fn(),
    onDuplicate: vi.fn(),
    onInstanceCount: vi.fn(),
    onAssetSlotRestored: restored,
  };
  const view = render(<EditorChrome {...props} requestedAssetSlot={{ controlId: 'scene.music' }} />);
  expect(screen.queryByRole('region', { name: 'Restored picker' })).toBeNull();
  expect(restored).toHaveBeenCalledOnce();
  view.rerender(
    <EditorChrome {...props} session={{ ...session, readOnly: false }} requestedAssetSlot={{ controlId: 'unknown' }} />,
  );
  expect(screen.queryByRole('region', { name: 'Restored picker' })).toBeNull();
  expect(restored).toHaveBeenCalledTimes(2);
});

it.each(['__proto__', 'constructor'])('ignores a return target that is not an own entity: %s', (entityId) => {
  const manifest = {
    palette: { categories: [], items: [] },
    tools: [],
    controls: [
      {
        id: 'hero.attack',
        label: 'Attack',
        scope: 'instance',
        path: '/props/hero.attack',
        widget: { kind: 'asset', assetKind: 'animation' },
        default: { id: 't3:game/hero', clip: 'idle' },
      },
    ],
  } as unknown as GameManifest;
  const session = {
    doc: { schemaVersion: 1, globals: {}, entities: {} },
    selection: [],
    readOnly: false,
    saved: 'saved',
    tool: 'select',
    canUndo: false,
    canRedo: false,
  } as unknown as EditorSessionState;
  const restored = vi.fn();
  render(
    <EditorChrome
      gameId="game"
      manifest={manifest}
      session={session}
      onCommand={vi.fn()}
      onTool={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onInstanceCount={vi.fn()}
      requestedAssetSlot={{ controlId: 'hero.attack', entityId }}
      onAssetSlotRestored={restored}
    />,
  );
  expect(screen.queryByRole('region', { name: 'Restored picker' })).toBeNull();
  expect(restored).toHaveBeenCalledOnce();
});
