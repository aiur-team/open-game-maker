import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { asset } from '../editor/place/place.testing';
import { readChatAssets, resetChatAssetDrafts, sentAssets, stageChatAssets, withChatAssetIds } from './asset-draft';
import { ComposerAssetTags, SentAssetTags } from './ComposerAssetTags';

const catalogueAsset = vi.hoisted(() => vi.fn());
vi.mock('../../routes/catalogue/api', async (original) => ({ ...(await original<object>()), catalogueAsset }));

const draft = 'pieces';
const names = ['Torch', 'Barrel', 'Chest', 'Table', 'Banner'];
const pieces = (count: number) => names.slice(0, count).map((name) => ({ id: name.toLowerCase(), name }));
function Tags() {
  return <ComposerAssetTags draftKey={draft} assets={readChatAssets(draft)} />;
}
const show = (count: number) => {
  stageChatAssets(draft, pieces(count));
  const view = render(<Tags />);
  return { again: () => view.rerender(<Tags />) };
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  ),
);
afterEach(() => {
  cleanup();
  resetChatAssetDrafts();
  vi.unstubAllGlobals();
  catalogueAsset.mockReset();
});

describe('the pieces in the message', () => {
  it('have a tag each up to four, and are one stack from five on', () => {
    const { again } = show(4);
    expect(screen.getAllByRole('button', { name: /^Review / })).toHaveLength(4);
    act(() => stageChatAssets(draft, [{ id: 'banner', name: 'Banner' }]));
    again();
    expect(button('Review Torch + 4 more')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Tagged assets' })).toHaveAttribute('data-stacked');
  });

  it('change what is sent from their review', () => {
    const { again } = show(2);
    fireEvent.click(button('Review Barrel'));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /thumbs up/iu }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    again();
    expect(readChatAssets(draft)).toMatchObject([{ id: 'torch' }, { id: 'barrel', review: 'want' }]);
  });

  it('open the list of all from the stack, and a row taken out there leaves the message', () => {
    const { again } = show(5);
    fireEvent.click(button('Review Torch + 4 more'));
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: /remove|clear/iu })[0]!);
    again();
    expect(readChatAssets(draft)).toHaveLength(4);
  });
});

describe('a sent message', () => {
  const sent = [
    { id: 't1:cellar/wall-torch@1', name: 'Torch', review: 'want' as const, note: 'By the door' },
    { id: 't1:cellar/barrel@1', name: 'Barrel' },
  ];

  it.each([false, true])('gives its pieces and its own words back (words first: %s)', (instructionFirst) => {
    const text = withChatAssetIds('Add some detail\n\nbut not much', sent, { instructionFirst });
    expect(sentAssets(text)).toEqual({
      words: 'Add some detail\n\nbut not much',
      assets: [{ id: sent[0]!.id, review: 'want', note: 'By the door' }, { id: sent[1]!.id }],
    });
  });

  it('keeps words that only look like it', () => {
    for (const words of ['Asset IDs: [oops]', 'Asset IDs: which ones?', 'Hello'])
      expect(sentAssets(words)).toEqual({ words, assets: [] });
  });

  it('shows the catalogue’s names, and a readable one for a piece it does not know', async () => {
    catalogueAsset.mockImplementation(async (id: string) => {
      if (id !== sent[1]!.id) throw new Error('gone');
      return asset(id, 'Old Barrel');
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SentAssetTags assets={sent.map(({ id }) => ({ id }))} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Old Barrel')).toBeVisible();
    expect(screen.getByText('wall torch')).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
