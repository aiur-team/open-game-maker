import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { stubAudio } from '../../components/glass/asset-browser/audio.testing';
import { PanelNavigationContext } from './panel-navigation';
import { SearchAssets } from './SearchAssets';
import { renderEditor } from './shell/shell.testing';
import Sound from './slots/sound';

vi.mock('../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

const track = {
  id: 't1:music/dawn@1',
  title: 'Dawn',
  kind: 'music',
  pack: { id: 'morning', title: 'Morning' },
  rights: { uses: ['in-game'] },
  previews: { source: '/api/catalog/media/dawn' },
};
const paths: string[][] = [];

beforeEach(() => {
  stubAudio();
  paths.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith('/allowlist')) return Response.json({ assets: [{ id: track.id }] });
      if (!input.endsWith('/browser')) return Response.json({ packs: [], nodes: [] });
      paths.push((JSON.parse(String(init!.body)) as { path: string[] }).path);
      const found = { assets: [track], packs: { morning: 1 }, nextCursor: null, editorFilterApplied: true };
      return Response.json({ ...found, categories: [], trail: [] });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const navigation = { chat: vi.fn(), openChat: vi.fn(), closeChat: vi.fn(), map: vi.fn(), closeMap: vi.fn() };
function open(props: Partial<Parameters<typeof renderEditor>[0]> = {}, chatDisabledReason?: string) {
  const Search = () => (
    <PanelNavigationContext value={{ ...navigation, chatOpen: false, chatDisabledReason }}>
      <SearchAssets path={['audio', 'music']} />
    </PanelNavigationContext>
  );
  const editor = renderEditor({ slots: { sound: Search }, ...props });
  fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
  const search = screen.getByRole('button', { name: 'Search assets' });
  search.focus();
  fireEvent.click(search);
  return { ...editor, search, sheet: within(screen.getByRole('region', { name: 'Search assets' })) };
}

it("opens at the chip's kind of asset and sends what is selected to the chat", async () => {
  const onAttachAssets = vi.fn();
  const { sheet, search } = open({ onAttachAssets });
  expect(search.closest('.ab-tools')).not.toBeNull();
  fireEvent.click(await sheet.findByRole('checkbox', { name: /^Select Dawn/u }));
  expect(paths[0]).toEqual(['audio', 'music']);
  fireEvent.click(sheet.getByRole('button', { name: 'Attach to chat' }));
  await waitFor(() => expect(onAttachAssets).toHaveBeenCalledTimes(1));
  expect(onAttachAssets.mock.calls[0]![0]).toMatchObject([{ id: track.id, name: 'Dawn' }]);
  expect(navigation.openChat).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('region', { name: 'Search assets' })).toBeNull();
});

it.each([
  [{ agentEditDisabledReason: 'Someone else is editing' }, undefined],
  [{}, 'Only the owner can chat.'],
])('rates as usual, without the chat, while the chat takes no requests (%j, %s)', async (edits, chat) => {
  const { sheet } = open({ onAttachAssets: vi.fn(), ...edits }, chat);
  fireEvent.click(await sheet.findByRole('checkbox', { name: /^Select Dawn/u }));
  expect(sheet.getByRole('button', { name: 'Thumbs down on the selection' })).toBeVisible();
  expect(sheet.getByRole('button', { name: 'Add a note to the selection' })).toBeVisible();
  expect(sheet.queryByRole('button', { name: 'Attach to chat' })).toBeNull();
});

it.each(['Back', 'Escape'])(
  'goes back to its button with %s, and keeps a controller on the sheet until then',
  (way) => {
    const { search } = open();
    const back = screen.getByRole('button', { name: 'Back to the editor' });
    expect(back).toHaveFocus();
    expect(back.closest('[data-controller-focus-scope]')).toContainElement(
      screen.getByRole('region', { name: 'Search assets' }),
    );
    if (way === 'Back') fireEvent.click(back);
    else fireEvent.keyDown(back, { key: 'Escape' });
    expect(back).not.toBeInTheDocument();
    expect(search).toHaveFocus();
  },
);

it('goes back to its button on a phone too, where the sheet hides the editor until it is gone', async () => {
  const { search } = open();
  /* jsdom has no styles, so this stands in for the rule in glass-editor-place.css. */
  const seen = vi.fn(() => document.querySelector('[data-editor-asset-overlay]') === null);
  Object.defineProperty(search, 'checkVisibility', { value: seen });
  fireEvent.click(screen.getByRole('button', { name: 'Back to the editor' }));
  await waitFor(() => expect(search).toHaveFocus());
});

it('closes the sheet that was open when the panel beside it opens another', () => {
  renderEditor({ size: 'desktop', slots: { sound: Sound } });
  fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
  expect(screen.getByRole('region', { name: 'Use for Music' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Search assets' }));
  expect(screen.queryByRole('region', { name: 'Use for Music' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Search assets' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Add from the catalogue' }));
  expect(screen.queryByRole('region', { name: 'Search assets' })).toBeNull();
});
