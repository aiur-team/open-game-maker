import { memo, useMemo, useState } from 'react';
import type { EditorLibrary } from '@ogm/contracts/browser';

import { GlassEditorChip, GlassEditorSearch, GlassEditorThumbnail, GlassSegmented } from '../../../components/glass';
import {
  chooseBrowse,
  chooseGroup,
  choosePack,
  filterLibrary,
  LIBRARY_BROWSE_OPTIONS,
  tagChips,
  toggleTag,
  type BrowseBy,
  type LibraryFilter,
} from '../library/library-filter';

export const MapPicks = memo(function MapPicks({
  library,
  thumbnail,
  armed,
  onPick,
  loading = false,
}: {
  library: EditorLibrary;
  thumbnail(id: string): string | undefined;
  armed?: string;
  onPick(id: string): void;
  loading?: boolean;
}) {
  const [selectedFilter, setFilter] = useState<LibraryFilter>();
  const [query, setQuery] = useState('');
  const ground = library.groups.find(({ id }) => id === 'ground' || id === 'floor')?.id;
  const filter = useMemo<LibraryFilter>(() => {
    if (!selectedFilter) return { query, group: ground };
    const { group, pack } = selectedFilter;
    return {
      ...selectedFilter,
      query,
      group: library.groups.some(({ id }) => id === group) ? group : undefined,
      pack: library.packs.some(({ id }) => id === pack) ? pack : undefined,
    };
  }, [selectedFilter, query, ground, library.groups, library.packs]);
  const browse = filter.browse ?? 'type';
  const items = useMemo(() => filterLibrary(library, filter), [library, filter]);
  const tags = useMemo(() => (browse === 'tags' ? tagChips(library, filter) : []), [library, browse, filter]);
  const chips =
    browse === 'type'
      ? library.groups.map(({ id, label }) => ({
          id,
          label,
          selected: filter.group === id,
          onPick: () => setFilter(chooseGroup(filter, id)),
        }))
      : browse === 'set'
        ? library.packs.map(({ id, label }) => ({
            id,
            label,
            selected: filter.pack === id,
            onPick: () => setFilter(choosePack(filter, id)),
          }))
        : tags.map(({ value, label }) => ({
            id: value,
            label,
            selected: filter.tags?.includes(value) ?? false,
            onPick: () => setFilter(toggleTag(filter, value)),
          }));

  return (
    <>
      <GlassEditorSearch value={query} onValueChange={setQuery} />
      <GlassSegmented
        label="Browse by"
        value={browse}
        options={LIBRARY_BROWSE_OPTIONS}
        density="compact"
        onValueChange={(value) => setFilter(chooseBrowse(filter, value as BrowseBy))}
      />
      {chips.length > 0 && (
        <div
          className="map-pick-chips"
          role="group"
          aria-label={browse === 'type' ? 'Kinds' : browse === 'set' ? 'Sets' : 'Tags'}
        >
          {chips.map(({ id, ...chip }) => (
            <GlassEditorChip key={id} {...chip} />
          ))}
        </div>
      )}
      <div className="map-pick-grid" role="group" aria-label="Pieces" aria-busy={loading}>
        {items.map(({ id, label }) => (
          <GlassEditorThumbnail
            key={id}
            label={label}
            url={thumbnail(id)}
            selected={armed === id}
            onPick={() => onPick(id)}
          />
        ))}
      </div>
      {loading ? <p role="status">Loading assets…</p> : items.length === 0 ? <p>No matching assets</p> : null}
    </>
  );
});
