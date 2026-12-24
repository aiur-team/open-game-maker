import { BrowserImage, itemArtKey, itemImage } from './AssetBrowserCards';
import './asset-browser-art.css';
import type { AssetBrowserItem } from './types';

/** The small square picture of one asset, for a row or a heading. */
export function AssetBrowserArt({ item }: { item: AssetBrowserItem }) {
  return (
    <span className="asset-browser-art">
      <BrowserImage image={itemImage(item)} icon={item.kind} artKey={itemArtKey(item)} />
    </span>
  );
}
