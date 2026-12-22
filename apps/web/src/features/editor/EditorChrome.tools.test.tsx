import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { EditorChrome } from './EditorChrome';
import type { EditorSessionState } from './session';

/* #3818: today's editor keeps its tools and the game's settings around the game, never in the menu's More. */

const doc = { schemaVersion: 1 as const, globals: {}, entities: {} };
const manifest = {
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: ['select', 'place'],
  controls: [
    {
      id: 'world.dark',
      label: 'Dark',
      scope: 'global',
      path: '/globals/world.dark',
      widget: { kind: 'toggle' },
      default: false,
    },
  ],
} as unknown as GameManifest;
const withPanels = { ...manifest, editorPanels: [{ id: 'audio', controls: [] }] } as GameManifest;
const calls = { onTool: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(), onCommand: vi.fn(), onCanvasChange: vi.fn() };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderChrome(game: GameManifest, { canRedo = true } = {}) {
  const session = { doc, selection: [], readOnly: false, saved: 'saved', tool: 'select', canUndo: true, canRedo };
  render(
    <>
      <span id="studio-editor-history" data-testid="top" />
      <EditorChrome
        gameId="game"
        manifest={game}
        session={session as unknown as EditorSessionState}
        defaults={doc}
        onDelete={vi.fn()}
        onDuplicate={vi.fn()}
        onInstanceCount={vi.fn()}
        onPanelAction={vi.fn()}
        onPanelRevert={vi.fn()}
        onPanelSave={vi.fn()}
        {...calls}
      />
    </>,
  );
}

it.each([
  ['without panels', manifest],
  ['with panels', withPanels],
])('keeps every tool and setting at hand %s', (_, game) => {
  renderChrome(game, { canRedo: false });
  const top = within(screen.getByTestId('top'));
  fireEvent.click(top.getByRole('button', { name: 'Undo' }));
  expect(calls.onUndo).toHaveBeenCalledOnce();
  expect(top.getByRole('button', { name: 'Redo' })).toBeDisabled();

  const tools = within(screen.getByRole('navigation', { name: 'Tools' }));
  expect(tools.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(tools.getByRole('button', { name: 'Place' }));
  expect(calls.onTool).toHaveBeenCalledWith('place');

  fireEvent.click(tools.getByRole('button', { name: 'Settings' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Dark' }));
  expect(calls.onCommand).toHaveBeenCalledWith({ op: 'set', control: 'world.dark', targets: 'global', value: true });
  fireEvent.click(screen.getByRole('switch', { name: 'Snap' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Grid size' }), { target: { value: '0.5' } });
  expect(calls.onCanvasChange).toHaveBeenLastCalledWith({ snap: { version: 1, enabled: false, grid: 0.5 } });
});

it('shows one panel at a time beside the picks', () => {
  renderChrome(withPanels);
  fireEvent.click(screen.getByRole('button', { name: 'Audio' }));
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('region', { name: 'Settings' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Audio' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Collapse panel' }));
  expect(screen.queryByRole('region', { name: 'Settings' })).toBeNull();
});
