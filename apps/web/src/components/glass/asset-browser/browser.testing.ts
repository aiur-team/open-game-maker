import { vi } from 'vitest';

import type { AssetBrowserItem, AssetBrowserReview, GlassAssetBrowserProps } from './types';

const votes = { allowed: 'want', disliked: 'avoid', unallowed: undefined } as const;

/** What a tap on an asset opens, with the rating its state stands for. */
export const reviewOf = (item: AssetBrowserItem): AssetBrowserReview => ({
  title: item.name,
  vote: item.state && votes[item.state],
  note: item.note,
  canAllow: item.canAllow !== false,
  onApply: vi.fn(),
});

/** What every browser needs, however little it shows. */
export const emptyBrowser: GlassAssetBrowserProps = {
  breadcrumbs: [{ id: 'assets', label: 'Assets', onClick: vi.fn() }],
  itemReview: reviewOf,
  selected: [],
  onToggle: vi.fn(),
  onClear: vi.fn(),
};
