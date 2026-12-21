import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AiurComposer } from './AiurComposer';
import { resetChatAssetDrafts, stageChatAssets } from './asset-draft';

afterEach(() => {
  cleanup();
  resetChatAssetDrafts();
});

it('shows each tag’s thumb and note and sends them with the up arrow', async () => {
  const draft = 'chips';
  const postText = vi.fn().mockResolvedValue(undefined);
  stageChatAssets(draft, [
    { id: 'knight', name: 'Knight', review: 'want' },
    { id: 'mage', name: 'Mage', review: 'avoid', note: 'Too shiny' },
    { id: 'druid', name: 'Druid' },
  ]);
  render(<AiurComposer jobId="draft" assetDraftKey={draft} postText={postText} />);

  const tags = screen.getByLabelText('Tagged assets');
  const [knight, mage, druid] = within(tags)
    .getAllByText(/^(Knight|Mage|Druid)$/u)
    .map((label) => label.parentElement!);
  expect(within(knight!).getByRole('img', { name: 'Thumbs up' })).toBeInTheDocument();
  expect(within(mage!).getByRole('img', { name: 'Thumbs down' })).toBeInTheDocument();
  expect(within(mage!).getByText('Too shiny')).toBeInTheDocument();
  expect(within(druid!).queryByRole('img')).toBeNull();

  const send = screen.getByRole('button', { name: 'Send tagged assets' });
  expect(send.querySelector('path')).toHaveAttribute('d', 'M128 208V48M72 104l56-56 56 56');
  await act(async () => fireEvent.click(send));
  expect(postText).toHaveBeenCalledWith(
    'draft',
    [
      'Asset IDs: ["knight","mage","druid"]',
      'Asset notes: [{"id":"mage","note":"Too shiny"}]',
      'Asset reviews: [{"id":"knight","review":"want"},{"id":"mage","review":"avoid"}]',
    ].join('\n'),
    undefined,
  );
});
