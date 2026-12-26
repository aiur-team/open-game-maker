import { useId } from 'react';

import { SelectAllCircle } from './AssetBrowserCards';
import type { AssetBrowserView } from './types';

/** How much the open view lists, and, while several assets are being selected, one control for all of it. */
export function AssetBrowserViewHead({ view, bulk }: { view: AssetBrowserView; bulk: boolean }) {
  const id = useId();
  const { title, count, selected, selecting, onToggle } = view;
  return (
    <div className="asset-browser-view-head">
      <span aria-live="polite">{`${count.toLocaleString('en')} ${count === 1 ? 'asset' : 'assets'}`}</span>
      {bulk && (
        <>
          <label htmlFor={id}>{selecting ? 'Selecting…' : 'Select all'}</label>
          <SelectAllCircle id={id} title={title} selected={selected} selecting={selecting} onToggle={onToggle} />
        </>
      )}
    </div>
  );
}
