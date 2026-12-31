import { useId } from 'react';

import { SelectAllCircle } from './AssetBrowserCards';
import type { AssetBrowserView } from './types';

/** While several assets are being selected: how much the open view lists, and one control for all of it. */
export function AssetBrowserViewHead({ view }: { view: AssetBrowserView }) {
  const id = useId();
  const { title, count, selected, selecting, onToggle } = view;
  return (
    <div className="asset-browser-view-head">
      <span aria-live="polite">{`${count.toLocaleString('en')} ${count === 1 ? 'asset' : 'assets'}`}</span>
      <label htmlFor={id}>{selecting ? 'Selecting…' : 'Select all'}</label>
      <SelectAllCircle id={id} title={title} selected={selected} selecting={selecting} onToggle={onToggle} />
    </div>
  );
}
