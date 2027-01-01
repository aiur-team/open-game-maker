import { useEffect, useRef } from 'react';

import { CatalogueSearch } from '../CatalogueSearch';

/**
 * The open search, above the row of breadcrumbs and tools: the microphone stays, and an X or Escape empties and closes
 * it (Kevin, 2027-01-01, #5174). Opening it puts the cursor in it; a search still open from before does not take focus.
 */
export function AssetBrowserFind({
  search,
  focus,
  onClose,
}: {
  search: { value: string; onChange(value: string): void };
  focus: boolean;
  onClose(): void;
}) {
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) field.current?.querySelector('input')?.focus();
  }, [focus]);
  return (
    <div
      ref={field}
      className="asset-browser-find"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        search.onChange('');
        onClose();
      }}
    >
      <CatalogueSearch {...search} onClose={onClose} />
    </div>
  );
}
