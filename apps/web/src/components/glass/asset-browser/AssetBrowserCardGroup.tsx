import { useCallback, useState, type ReactNode } from 'react';

import type { AssetBrowserGroup, AssetBrowserItem } from './types';

export function AssetBrowserCardGroup({
  group,
  oneRow,
  renderCard,
}: {
  group: AssetBrowserGroup;
  /** Show as many as fill the first row, however many columns fit. */
  oneRow?: boolean;
  renderCard(item: AssetBrowserItem): ReactNode;
}) {
  const [columns, setColumns] = useState<number>();
  const measure = useCallback((grid: HTMLElement | null) => {
    if (!grid || typeof ResizeObserver === 'undefined') return;
    const count = () => {
      const tracks = getComputedStyle(grid).gridTemplateColumns;
      setColumns(tracks.includes('px') ? tracks.split(' ').length : undefined);
    };
    count();
    const observer = new ResizeObserver(count);
    observer.observe(grid);
    return () => observer.disconnect();
  }, []);
  const items = oneRow ? group.items.slice(0, columns) : group.items;
  return (
    <section className="asset-browser-group" aria-label={group.label}>
      {group.label && (
        <h3 className="asset-browser-pack">
          {group.label} <span>{items.length}</span>
        </h3>
      )}
      <div className="asset-browser-grid" ref={oneRow ? measure : undefined}>
        {items.map(renderCard)}
      </div>
    </section>
  );
}
