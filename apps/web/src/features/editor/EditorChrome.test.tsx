import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { EditorChrome } from './EditorChrome';
import { PanelNavigationContext } from './panel-navigation';
import type { EditorSessionState } from './session';

vi.mock('./EditorAssetPicker', () => ({
  EditorAssetPicker: ({ onAdd }: { onAdd(): void }) => <button onClick={onAdd}>Add from the catalogue</button>,
}));
vi.mock('../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: ({
    game,
    surface,
    onAttach,
  }: {
    game: { id: string; name: string };
    surface: string;
    onAttach(items: { id: string; name: string }[]): void;
  }) => (
    <button onClick={() => onAttach([{ id: 'knight', name: 'Knight' }])}>
      {surface}: {game.name}
    </button>
  ),
}));

const manifest = {
  palette: {
    categories: [{ id: 'actors', label: 'Actors', kind: 'items' }],
    items: [{ prefab: 'skeleton', label: 'Skeleton', category: 'actors', hint: 'A bony guard' }],
  },
  tools: ['select', 'place'],
} as unknown as GameManifest;

const session = {
  doc: { schemaVersion: 1, globals: {}, entities: {} },
  selection: [],
  tool: 'select',
  canUndo: false,
  canRedo: false,
} as unknown as EditorSessionState;

function Screen() {
  const [prefab, setPrefab] = useState<string>();
  return (
    <>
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
        onCanvasChange={(value) => setPrefab(value.prefab)}
      />
      <output data-testid="canvas-prefab">{prefab ?? ''}</output>
    </>
  );
}

afterEach(cleanup);

describe('EditorChrome', () => {
  it('opens the shared picks sheet over the editor and sends IDs to the existing chat', () => {
    const onAttachAssets = vi.fn();
    const openChat = vi.fn();
    const withAssetSlot = {
      ...manifest,
      controls: [
        {
          id: 'world.music',
          label: 'Music',
          scope: 'global',
          path: '/globals/world.music',
          widget: { kind: 'asset', assetKind: 'music' },
          default: { id: 'original' },
        },
      ],
    };
    render(
      <PanelNavigationContext.Provider
        value={{
          chat: vi.fn(),
          closeChat: vi.fn(),
          map: vi.fn(),
          closeMap: vi.fn(),
          openChat,
          mapOpen: false,
          chatOpen: false,
        }}
      >
        <EditorChrome
          gameId="game"
          gameName="Sample"
          manifest={withAssetSlot}
          session={session}
          onCommand={vi.fn()}
          onTool={vi.fn()}
          onUndo={vi.fn()}
          onRedo={vi.fn()}
          onDelete={vi.fn()}
          onDuplicate={vi.fn()}
          onInstanceCount={vi.fn()}
          onAttachAssets={onAttachAssets}
        />
      </PanelNavigationContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Music' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
    expect(screen.getByRole('region', { name: 'Add assets' })).toHaveClass('ogm-glass-sheet');
    fireEvent.click(screen.getByRole('button', { name: 'Back to the editor' }));
    expect(screen.queryByRole('region', { name: 'Add assets' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
    fireEvent.click(screen.getByRole('button', { name: 'picks: Sample' }));
    expect(onAttachAssets).toHaveBeenCalledWith([{ id: 'knight', name: 'Knight' }]);
    expect(openChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region', { name: 'Add assets' })).toBeNull();
  });
  it('opens the first category with a placeable starter item', () => {
    const starter = {
      ...manifest,
      palette: {
        categories: [
          { id: 'trees', label: 'Trees', kind: 'items' },
          { id: 'water', label: 'Ground', kind: 'items' },
        ],
        items: [{ prefab: 'scenery-band:grass', label: 'Grass', category: 'water' }],
      },
    } as GameManifest;
    render(
      <EditorChrome
        gameId="game"
        manifest={starter}
        session={session}
        onCommand={vi.fn()}
        onTool={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onInstanceCount={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Ground' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Grass' })).toBeVisible();
  });
  it('puts editing tools into the menu target when the app provides one', () => {
    const { container } = render(
      <>
        <div id="studio-editor-tools" />
        <Screen />
      </>,
    );
    expect(container.querySelector('#studio-editor-tools .editor-tools')).toBeVisible();
    const tools = container.querySelector('#studio-editor-tools .editor-tools')!;
    for (const button of tools.querySelectorAll('button')) expect(button).toHaveClass('ogm-glass-button');
    expect(tools.querySelector('input[type="checkbox"]')!.parentElement).toHaveClass('ogm-glass-checkbox');
    expect(tools.querySelector('input[type="number"]')).toHaveClass('ogm-glass-input');
    expect(container.querySelector('#studio-editor-tools .editor-inspector')).toBeVisible();
    expect(container.querySelector('.editor-inspector-stack .editor-tools')).toBeNull();
    expect(container.querySelector('.editor-inspector-stack .editor-inspector')).toBeNull();
  });
  it('requests a lighting change when a no-build scene is request-only', () => {
    const request = vi.fn();
    const sceneryManifest = {
      ...manifest,
      capabilities: ['scenery'],
      palette: { categories: [{ id: 'light', label: 'Light', kind: 'panel' }], items: [] },
    } as GameManifest;
    const props = {
      gameId: 'game',
      session: { ...session, readOnly: true },
      onCommand: vi.fn(),
      onTool: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onDelete: vi.fn(),
      onDuplicate: vi.fn(),
      onInstanceCount: vi.fn(),
      onRequestLight: request,
    };
    render(<EditorChrome {...props} manifest={sceneryManifest} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cave' }));
    expect(request).toHaveBeenCalledWith('cave');
  });
  it('clears a selected item from the canvas when the palette changes', () => {
    const onCanvasChange = vi.fn();
    const props = {
      gameId: 'game',
      session,
      onCommand: vi.fn(),
      onTool: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onDelete: vi.fn(),
      onDuplicate: vi.fn(),
      onInstanceCount: vi.fn(),
      onCanvasChange,
    };
    const view = render(<EditorChrome {...props} manifest={manifest} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    expect(onCanvasChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: 'skeleton' }));
    view.rerender(<EditorChrome {...props} manifest={{ ...manifest, palette: { categories: [], items: [] } }} />);
    expect(onCanvasChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: undefined }));
  });
  it('clears an armed prefab when the host rail switches away from Place', () => {
    const onCanvasChange = vi.fn();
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
      onCanvasChange,
    };
    const view = render(<EditorChrome {...props} session={{ ...session, tool: 'place' }} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Skeleton' }), { pointerId: 1 });
    expect(onCanvasChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: 'skeleton' }));
    view.rerender(<EditorChrome {...props} session={{ ...session, tool: 'select' }} />);
    expect(onCanvasChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: undefined }));
  });
  it('selects the first category when a fallback palette arrives after the game manifest', () => {
    const empty = { ...manifest, palette: { categories: [], items: [] } };
    const props = {
      gameId: 'game',
      session,
      onCommand: vi.fn(),
      onTool: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onDelete: vi.fn(),
      onDuplicate: vi.fn(),
      onInstanceCount: vi.fn(),
    };
    const view = render(<EditorChrome {...props} manifest={empty} />);
    view.rerender(<EditorChrome {...props} manifest={manifest} />);
    expect(screen.getByRole('button', { name: 'Skeleton' })).toBeVisible();
  });
  it('submits an undoable light change from the scenery tab', () => {
    const submit = vi.fn();
    const sceneryManifest = {
      ...manifest,
      capabilities: ['scenery'],
      palette: { categories: [{ id: 'light', label: 'Light', kind: 'panel' }], items: [] },
    } as GameManifest;
    const scenerySession = {
      ...session,
      doc: {
        schemaVersion: 1,
        globals: { 'scenery.settings': { lighting: 'night' }, 'scenery.lighting': 'night' },
        entities: {},
      },
      submit,
    } as unknown as EditorSessionState;
    render(
      <EditorChrome
        gameId="game"
        manifest={sceneryManifest}
        session={scenerySession}
        onCommand={vi.fn()}
        onTool={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onInstanceCount={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Cave' })).toHaveClass('ogm-glass-button');
    fireEvent.click(screen.getByRole('button', { name: 'Cave' }));
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        patches: [expect.objectContaining({ path: ['globals', 'scenery.lighting'], value: 'cave' })],
      }),
    );
  });

  it('swaps the backdrop and lists placed scenery', () => {
    const submit = vi.fn();
    const setSelection = vi.fn();
    const onTool = vi.fn();
    const onCanvasChange = vi.fn();
    const backdrop = {
      assetId: 'forest',
      landscape: { fit: 'cover', anchor: [0.5, 0.5] },
      portrait: { fit: 'contain', anchor: [0.5, 0.5] },
    };
    const sceneryManifest = {
      ...manifest,
      capabilities: ['scenery'],
      palette: {
        categories: [{ id: 'backdrops', label: 'Backdrops', kind: 'items' }],
        items: [
          { prefab: 'scenery-backdrop:clearing', label: 'Clearing', category: 'backdrops' },
          { prefab: 'scenery:tree', label: 'Tree', category: 'backdrops' },
        ],
      },
    } as GameManifest;
    const scenerySession = {
      ...session,
      doc: {
        schemaVersion: 1,
        globals: { 'scenery.backdrop': backdrop },
        entities: { tree: { id: 'tree', prefab: 'scenery:oak', level: 'main', origin: 'creator', props: {} } },
      },
      submit,
      setSelection,
    } as unknown as EditorSessionState;
    render(
      <EditorChrome
        gameId="game"
        manifest={sceneryManifest}
        session={scenerySession}
        onCommand={vi.fn()}
        onTool={onTool}
        onCanvasChange={onCanvasChange}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onInstanceCount={vi.fn()}
      />,
    );
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Tree' }));
    expect(onCanvasChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: 'scenery:tree' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Clearing' }));
    expect(onCanvasChange).toHaveBeenLastCalledWith(expect.objectContaining({ prefab: undefined }));
    expect(onTool).toHaveBeenLastCalledWith('select');
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        patches: [
          expect.objectContaining({
            path: ['globals', 'scenery.backdrop'],
            value: { ...backdrop, assetId: 'clearing' },
          }),
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'oak' }));
    expect(setSelection).toHaveBeenCalledWith(['tree']);
  });

  it('maps real editor controls into the prototype rail, tray, and inspector regions', () => {
    const { container } = render(<Screen />);

    expect(container.querySelector('.editor-chrome > .editor-rail')).toBeVisible();
    expect(container.querySelector('.editor-chrome > .editor-palette')).toHaveTextContent('Actors');
    expect(container.querySelector('.editor-chrome > .editor-inspector-stack .editor-tools')).toBeVisible();
    expect(container.querySelector('.editor-chrome > .editor-inspector-stack .editor-inspector')).toBeVisible();
  });

  // A creator who taps a palette item and then the canvas must place that item. If the canvas learns the pick a
  // task after the palette shows it, a quick tap lands as a select-pick and nothing is placed (#297).
  it('hands the picked prefab to the canvas in the same commit that shows the pick', async () => {
    render(<Screen />);
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      if (seen.length === 0 && screen.queryByText('A bony guard') !== null) {
        seen.push(screen.getByTestId('canvas-prefab').textContent ?? '');
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    const act = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = act.IS_REACT_ACT_ENVIRONMENT;
    act.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      screen.getByRole('button', { name: 'Skeleton' }).click();
      await vi.waitFor(() => expect(seen).toHaveLength(1));
    } finally {
      act.IS_REACT_ACT_ENVIRONMENT = previous;
      observer.disconnect();
    }

    expect(seen).toEqual(['skeleton']);
  });
});

it('lets an ephemeral preview revert locally while disabling persistent save', () => {
  const revert = vi.fn();
  const tuning = {
    ...manifest,
    controls: [
      {
        id: 'hero.speed',
        label: 'Speed',
        scope: 'global',
        path: '/globals/hero.speed',
        widget: { kind: 'slider', min: 0, max: 10 },
        default: 1,
      },
    ],
    editorPanels: [{ id: 'tuning', controls: ['hero.speed'] }],
  } as GameManifest;
  render(
    <EditorChrome
      gameId="game"
      manifest={tuning}
      session={{
        ...session,
        ephemeral: true,
        saved: 'not-saved',
        doc: { schemaVersion: 1, globals: { 'hero.speed': 4 }, entities: {} },
      }}
      defaults={{ schemaVersion: 1, globals: { 'hero.speed': 1 }, entities: {} }}
      onPanelAction={vi.fn()}
      onPanelRevert={revert}
      onPanelSave={vi.fn()}
      onCommand={vi.fn()}
      onTool={vi.fn()}
      onUndo={vi.fn()}
      onRedo={vi.fn()}
      onDelete={vi.fn()}
      onDuplicate={vi.fn()}
      onInstanceCount={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tuning' }));
  expect(screen.getByRole('button', { name: 'Save as default' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Revert' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  expect(revert).toHaveBeenCalledOnce();
});
