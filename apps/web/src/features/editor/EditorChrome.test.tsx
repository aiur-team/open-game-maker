import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { EditorChrome } from './EditorChrome';
import type { EditorSessionState } from './session';
import type { SlotBrowser } from './SlotBrowser';

/* What it lists and picks are its own tests. */
vi.mock('./SlotBrowser', () => ({
  SlotBrowser: ({ slot, onPick }: Pick<ComponentProps<typeof SlotBrowser>, 'slot' | 'onPick'>) => (
    <button onClick={() => onPick([], { id: 'dawn' })}>Fill {slot.control.label}</button>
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
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'oak' }));
    expect(setSelection).toHaveBeenCalledWith(['tree']);
  });

  it('maps real editor controls into the prototype rail and tray regions', () => {
    const { container } = render(<Screen />);

    expect(container.querySelector('.editor-chrome > .editor-rail')).toBeVisible();
    expect(container.querySelector('.editor-chrome > .editor-palette')).toHaveTextContent('Actors');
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

describe('an asset slot', () => {
  const knight = (id: string) => ({ id, prefab: 'knight', level: 'main', origin: 'creator', props: {} });
  const doc = { schemaVersion: 1, globals: {}, entities: { a: knight('a'), b: knight('b') } };
  const theme = {
    id: 'hero.theme',
    label: 'Theme',
    scope: 'instance',
    path: '/props/hero.theme',
    widget: { kind: 'asset', assetKind: 'music' },
    default: { id: 'original' },
  };
  const slot = () => screen.queryByRole('button', { name: 'Fill Theme' });
  function openSlot() {
    const onCommand = vi.fn();
    const editor = (changes: Partial<EditorSessionState> = {}, suspended = false) => (
      <EditorChrome
        gameId="game"
        manifest={{ ...manifest, controls: [theme] } as unknown as GameManifest}
        session={{ ...session, doc, selection: ['a'], ...changes } as unknown as EditorSessionState}
        suspendEditorPortals={suspended}
        onCommand={onCommand}
        onTool={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onInstanceCount={vi.fn()}
      />
    );
    const { rerender } = render(editor());
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    return { onCommand, update: (...changes: Parameters<typeof editor>) => rerender(editor(...changes)) };
  }

  it('changes the thing it was opened for, even after another one is selected', () => {
    const { onCommand, update } = openSlot();
    update({ selection: ['b'] });
    fireEvent.click(slot()!);
    const value = { id: 'dawn' };
    expect(onCommand).toHaveBeenCalledExactlyOnceWith({ op: 'set', control: 'hero.theme', targets: ['a'], value });
    expect(slot()).toBeNull();
  });

  it('stays open while another page covers the editor, but not when the creator may no longer edit', () => {
    const { update } = openSlot();
    update({}, true);
    expect(slot()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Theme' })).toBeNull();
    update();
    expect(slot()).toBeVisible();
    // The settings are open too, as they were.
    expect(screen.getByRole('button', { name: 'Theme' })).toBeVisible();

    update({}, true);
    update({ readOnly: true }, true);
    update();
    expect(slot()).toBeNull();
  });
});
