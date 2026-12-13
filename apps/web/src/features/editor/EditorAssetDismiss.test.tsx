import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { startGamepadPoller } from '../../lib/input';
import { EditorChrome } from './EditorChrome';
import type { EditorSessionState } from './session';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderEditor({ inStudioMenu = false } = {}) {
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
    saved: 'saved',
    tool: 'select',
    canUndo: true,
    canRedo: false,
  } as unknown as EditorSessionState;
  const onCommand = vi.fn();
  const onUndo = vi.fn();
  // Opening must provide a way back before the allowlist request returns.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      {inStudioMenu && (
        <div className="studio-menu-control">
          <div className="game-menu-shade">
            <div id="studio-editor-tools" />
          </div>
        </div>
      )}
      <details open>
        <summary>Game editor</summary>
        <EditorChrome
          gameId="game"
          manifest={manifest}
          session={session}
          onCommand={onCommand}
          onUndo={onUndo}
          onTool={vi.fn()}
          onRedo={vi.fn()}
          onDelete={vi.fn()}
          onDuplicate={vi.fn()}
          onInstanceCount={vi.fn()}
        />
      </details>
    </QueryClientProvider>,
  );
  return { opener: screen.getByRole('button', { name: 'Music' }), onCommand, onUndo };
}

it.each(['Back', 'Escape'])('dismisses the loading picker with %s and restores the slot focus', (method) => {
  const { opener, onUndo, onCommand } = renderEditor();
  fireEvent.click(opener);
  const back = screen.getByRole('button', { name: 'Back to the editor' });
  expect(back).toHaveFocus();

  if (method === 'Back') fireEvent.click(back);
  else expect(fireEvent.keyDown(back, { key: 'Escape' })).toBe(false);

  expect(back).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
  expect(onUndo).not.toHaveBeenCalled();
  expect(onCommand).not.toHaveBeenCalled();
});

it('skips focus restoration if the slot is hidden when Back is pressed', () => {
  const { opener } = renderEditor();
  fireEvent.click(opener);
  const back = screen.getByRole('button', { name: 'Back to the editor' });
  const restoreSlot = vi.spyOn(opener, 'focus');

  opener.closest<HTMLElement>('.editor-inspector')!.hidden = true;
  fireEvent.click(back);

  expect(back).not.toBeInTheDocument();
  expect(restoreSlot).not.toHaveBeenCalled();
});

it('dismisses when the editor drawer containing its slot closes', async () => {
  const { opener } = renderEditor();
  fireEvent.click(opener);
  const back = screen.getByRole('button', { name: 'Back to the editor' });
  const restoreSlot = vi.spyOn(opener, 'focus');

  fireEvent.click(screen.getByText('Game editor'));

  await waitFor(() => expect(back).not.toBeInTheDocument());
  expect(restoreSlot).not.toHaveBeenCalled();
});

it('includes the picker in the Studio menu pointer boundary when opened from its inspector', () => {
  const { opener, onUndo, onCommand } = renderEditor({ inStudioMenu: true });
  expect(opener.closest('.studio-menu-control')).not.toBeNull();
  fireEvent.click(opener);
  const back = screen.getByRole('button', { name: 'Back to the editor' });
  expect(back.closest('[data-studio-menu-boundary]')).not.toBeNull();

  fireEvent.click(back);
  expect(opener).toHaveFocus();
  expect(onUndo).not.toHaveBeenCalled();
  expect(onCommand).not.toHaveBeenCalled();
});

it('consumes Escape from the Studio menu before it can close the invoking inspector', () => {
  const { opener } = renderEditor({ inStudioMenu: true });
  const menuEscape = vi.fn();
  document.addEventListener('keydown', menuEscape);
  try {
    fireEvent.click(opener);
    const back = screen.getByRole('button', { name: 'Back to the editor' });
    const snap = screen.getByRole('checkbox', { name: 'Snap' });
    snap.focus();
    expect(fireEvent.keyDown(snap, { key: 'Escape' })).toBe(false);
    expect(back).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(menuEscape).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('keydown', menuEscape);
  }
});

it('dismisses with Escape after focus moves to another editor control', () => {
  const { opener, onUndo, onCommand } = renderEditor();
  fireEvent.click(opener);
  const back = screen.getByRole('button', { name: 'Back to the editor' });
  const snap = screen.getByRole('checkbox', { name: 'Snap' });
  snap.focus();
  expect(snap).toHaveFocus();

  expect(fireEvent.keyDown(snap, { key: 'Escape' })).toBe(false);

  expect(back).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
  expect(onUndo).not.toHaveBeenCalled();
  expect(onCommand).not.toHaveBeenCalled();
});

it('opens with controller A and closes with B after focus moves to another editor control', () => {
  const { opener, onUndo, onCommand } = renderEditor();
  opener.focus();
  const buttons = [
    { pressed: true, value: 1 },
    { pressed: false, value: 0 },
  ];
  vi.stubGlobal('navigator', { getGamepads: () => [{ index: 0, axes: [], buttons }] });
  let nextFrame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
    nextFrame = frame;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const stop = startGamepadPoller();
  try {
    act(() => nextFrame(0));
    const back = screen.getByRole('button', { name: 'Back to the editor' });
    expect(back).toHaveFocus();
    const snap = screen.getByRole('checkbox', { name: 'Snap' });
    snap.focus();
    expect(snap).toHaveFocus();

    buttons[0] = { pressed: false, value: 0 };
    buttons[1] = { pressed: true, value: 1 };
    act(() => nextFrame(16));

    expect(back).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(onUndo).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});
