import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { asset } from '../editor/place/place.testing';
import { readChatAssets, resetChatAssetDrafts, sentAssets, stageChatAssets, withChatAssetIds } from './asset-draft';
import { AiurComposer } from './AiurComposer';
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
  vi.restoreAllMocks();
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

describe('the review of a piece in the message', () => {
  const composer = (count: number) => {
    stageChatAssets(draft, pieces(count));
    const postText = vi.fn().mockResolvedValue(undefined);
    render(<AiurComposer jobId="draft" assetDraftKey={draft} postText={postText} />);
    return postText;
  };

  it('keeps Enter in its note to itself', () => {
    const postText = composer(1);
    fireEvent.click(button('Review Torch'));
    const note = within(screen.getByRole('dialog')).getByRole('textbox');
    fireEvent.keyDown(note, { key: 'Enter' });
    expect(postText).not.toHaveBeenCalled();
    expect(readChatAssets(draft)).toHaveLength(1);
  });

  it('leaves the focus on a tag when the stack is gone by the time its list closes', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    composer(5);
    const stack = button('Review Torch + 4 more');
    stack.focus();
    fireEvent.click(stack);
    const list = within(screen.getByRole('dialog'));
    fireEvent.click(list.getAllByRole('button', { name: /remove|clear/iu })[0]!);
    fireEvent.click(list.getByRole('button', { name: 'Close ratings' }));
    await waitFor(() => expect(button('Review Barrel')).toHaveFocus());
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
    for (const words of [
      ...['Asset IDs: [oops]', 'Asset IDs: which ones?', 'Asset IDs: [1]', 'Asset IDs: []', 'Hello'],
      ...['Asset categories: [null]', 'Asset categories: [{"note":"x"}]', 'Asset notes: [{"ids":3}]'],
    ])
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
