import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

import { EditorChrome } from './EditorChrome';
import { PanelNavigationContext } from './panel-navigation';
import type { EditorSessionState } from './session';

const doc = { schemaVersion: 1, globals: {}, entities: {} };
const manifest = {
  palette: { categories: [{ id: 'actors', label: 'Actors', kind: 'items' }], items: [] },
  tools: ['select'],
  editorPanels: [{ id: 'map', controls: [] }],
} as unknown as GameManifest;
const session = { doc, selection: [], tool: 'select' } as unknown as EditorSessionState;

afterEach(cleanup);

/* The chat can be off while the rest of the editor works: only the game's owner may chat with its agent (#3791). */
it.each([undefined, "Only the game's owner can chat with its agent."])(
  'offers the chat from the rail, unless it is off: %s',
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
        />
      </PanelNavigationContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(chat).toHaveBeenCalledTimes(chatDisabledReason ? 0 : 1);
    expect(screen.getByRole('button', { name: 'Chat' }).getAttribute('title')).toBe(chatDisabledReason ?? null);
  },
);
