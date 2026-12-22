import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { AGENT_EDITS_REQUIRE_MAIN } from '../build-chat/edit';
import { EditorChrome } from './EditorChrome';
import { PanelNavigationContext } from './panel-navigation';
import type { EditorSessionState } from './session';

vi.mock('./EditorAssetPicker', () => ({
  EditorAssetPicker: ({ onAdd }: { onAdd(): void }) => <button onClick={onAdd}>Add from the catalogue</button>,
}));
vi.mock('../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: ({ onAttach }: { onAttach?(items: []): void }) => (
    <p>Assets{onAttach && <button onClick={() => onAttach([])}>Add to chat</button>}</p>
  ),
}));

const doc = { schemaVersion: 1, globals: {}, entities: {} };
const music = {
  id: 'world.music',
  label: 'Music',
  scope: 'global',
  path: '/globals/world.music',
  widget: { kind: 'asset', assetKind: 'music' },
  default: { id: 'original' },
};
const manifest = {
  palette: { categories: [{ id: 'actors', label: 'Actors', kind: 'items' }], items: [] },
  tools: ['select'],
  controls: [music],
  editorPanels: [{ id: 'map', controls: [] }],
} as unknown as GameManifest;
const session = { doc, selection: [], tool: 'select' } as unknown as EditorSessionState;

afterEach(cleanup);

/* The chat can be off while the rest of the editor works, as in an older version of the game (#3791). */
it.each([undefined, AGENT_EDITS_REQUIRE_MAIN])(
  'offers the chat from the rail and from the assets, unless it is off: %s',
  (chatDisabledReason) => {
    const chat = vi.fn();
    const navigation = {
      chat,
      closeChat: vi.fn(),
      map: vi.fn(),
      closeMap: vi.fn(),
      chatOpen: false,
      chatDisabledReason,
    };
    const nothing = vi.fn();
    render(
      <PanelNavigationContext.Provider value={navigation}>
        <EditorChrome
          gameId="game"
          manifest={manifest}
          session={session}
          defaults={doc}
          onCommand={nothing}
          onTool={nothing}
          onUndo={nothing}
          onRedo={nothing}
          onDelete={nothing}
          onDuplicate={nothing}
          onInstanceCount={nothing}
          onPanelAction={nothing}
          onPanelRevert={nothing}
          onPanelSave={nothing}
          onAttachAssets={nothing}
        />
      </PanelNavigationContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(chat).toHaveBeenCalledTimes(chatDisabledReason ? 0 : 1);
    expect(screen.getByRole('button', { name: 'Chat' }).getAttribute('title')).toBe(chatDisabledReason ?? null);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Music' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
    expect(screen.getByText('Assets')).toBeVisible();
    expect(screen.queryAllByRole('button', { name: 'Add to chat' })).toHaveLength(chatDisabledReason ? 0 : 1);
  },
);
