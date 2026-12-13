import type { EditorLibrary, EditorLibraryItem } from '@ogm/contracts/browser';

/** The three ways into the library (approved map builder browse sheet): by kind, by pack (set) or by tags. */
export type BrowseBy = 'type' | 'set' | 'tags';

export const LIBRARY_BROWSE_OPTIONS: { value: BrowseBy; label: string }[] = [
  { value: 'type', label: 'Type' },
  { value: 'set', label: 'Set' },
  { value: 'tags', label: 'Tags' },
];

/**
 * What the creator narrowed the library to: how they browse, a first chip (a kind, or a pack when browsing by set),
 * at most one finer chip per step, any number of cross-cutting tags, plus search words.
 */
export type LibraryFilter = {
  browse?: BrowseBy;
  group?: string;
  /** The family word (`Tree`). */
  tag?: string;
  pack?: string;
  size?: EditorLibraryItem['size'];
  /** Cross-cutting tags (`forest`, `medieval`); a piece must carry all of them. */
  tags?: readonly string[];
  query: string;
};

/** A finer chip: a kind, a family word (`Tree`), a pack (`Zombie Rural`) or a size, with how many pieces it keeps. */
export type FinerChip = { step: 'group' | 'tag' | 'pack' | 'size'; value: string; label: string; count: number };

/** A cross-cutting tag chip (`Forest`), with how many of the pieces shown now carry it. */
export type TagChip = { value: string; label: string; count: number };

/** Family words shown before packs; the rest stay reachable through search. */
const MAX_TAGS = 12;
const SIZE_LABELS = { small: 'Small', medium: 'Medium', large: 'Large' } as const;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export type SearchableLibraryItem = EditorLibraryItem & { searchLabel?: string };

/** Every search word must start a word of the piece's label, family, tags, pack or kind. */
export function matchesQuery(item: SearchableLibraryItem, query: string, packLabel = '', groupLabel = ''): boolean {
  const wanted = words(query);
  if (wanted.length === 0) return true;
  const have = words(
    `${item.label} ${item.searchLabel ?? ''} ${item.tag} ${(item.tags ?? []).join(' ')} ${packLabel} ${groupLabel}`,
  );
  return wanted.every((word) => have.some((candidate) => candidate.startsWith(word)));
}

export function filterLibrary(library: EditorLibrary, filter: LibraryFilter): EditorLibraryItem[] {
  const packs = new Map(library.packs.map((pack) => [pack.id, pack.label]));
  const groups = new Map(library.groups.map((group) => [group.id, group.label]));
  return library.items.filter(
    (item) =>
      (filter.group === undefined || item.group === filter.group) &&
      (filter.tag === undefined || item.tag === filter.tag) &&
      (filter.pack === undefined || item.pack === filter.pack) &&
      (filter.size === undefined || item.size === filter.size) &&
      (filter.tags ?? []).every((tag) => item.tags?.includes(tag)) &&
      matchesQuery(item, filter.query, packs.get(item.pack), groups.get(item.group)),
  );
}

/**
 * The finer chips under the first chip. By type, for the open kind: its most common family words, then its packs, then
 * sizes when the catalog measured them. By set, for the open pack: its kinds, then family words, then sizes. A step
 * with a single choice narrows nothing, so it shows no chips (unless that chip is on).
 */
export function finerChips(library: EditorLibrary, filter: LibraryFilter): FinerChip[] {
  const bySet = filter.browse === 'set';
  if (filter.browse === 'tags' || (bySet ? filter.pack : filter.group) === undefined) return [];
  const base = filterLibrary(library, bySet ? { pack: filter.pack, query: '' } : { group: filter.group, query: '' });
  /* By set, family words and sizes follow the open kind as well, so they never offer pieces of another kind. */
  const narrowed = bySet && filter.group !== undefined ? base.filter((item) => item.group === filter.group) : base;
  const count = (key: (item: EditorLibraryItem) => string | undefined, items = narrowed) => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const value = key(item);
      if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  const keep = (entries: [string, number][], on: string | undefined) => (entries.length > 1 || on ? entries : []);
  const packLabels = new Map(library.packs.map((pack) => [pack.id, pack.label]));
  const groupOrder = library.groups.map((group) => group.id);
  const tags = keep(
    count((item) => item.tag),
    filter.tag,
  );
  const topTags = tags.slice(0, MAX_TAGS);
  if (filter.tag && !topTags.some(([value]) => value === filter.tag)) topTags.push([filter.tag, 0]);
  const families = topTags.map(([value, n]) => ({ step: 'tag' as const, value, label: value, count: n }));
  const sizes = keep(
    count((item) => item.size),
    filter.size,
  ).map(([value, n]) => ({
    step: 'size' as const,
    value,
    label: SIZE_LABELS[value as keyof typeof SIZE_LABELS] ?? value,
    count: n,
  }));
  if (bySet) {
    const groupLabels = new Map(library.groups.map((group) => [group.id, group.label]));
    const kinds = keep(
      count((item) => item.group, base),
      filter.group,
    )
      /* Kinds keep the sheet's own order, not the count order, so they read like the kind row. */
      .sort((a, b) => groupOrder.indexOf(a[0]) - groupOrder.indexOf(b[0]))
      .map(([value, n]) => ({ step: 'group' as const, value, label: groupLabels.get(value) ?? value, count: n }));
    return [...kinds, ...families, ...sizes];
  }
  return [
    ...families,
    ...keep(
      count((item) => item.pack),
      filter.pack,
    )
      .filter(([value]) => value !== '')
      .map(([value, n]) => ({
        step: 'pack' as const,
        value,
        label: packLabels.get(value) ?? value,
        count: n,
      })),
    ...sizes,
  ];
}

/**
 * The tag chips: every cross-cutting tag among the pieces the chosen tags (and search) keep, most common first. A tag
 * every one of those pieces carries narrows nothing, so it shows only while it is on.
 */
export function tagChips(library: EditorLibrary, filter: LibraryFilter): TagChip[] {
  const chosen = filter.tags ?? [];
  const shown = filterLibrary(library, { tags: chosen, query: filter.query });
  const counts = new Map<string, number>(chosen.map((tag) => [tag, 0]));
  for (const item of shown) for (const tag of item.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts]
    .filter(([tag, n]) => chosen.includes(tag) || (n > 0 && n < shown.length))
    .sort(
      (a, b) =>
        Number(chosen.includes(b[0])) - Number(chosen.includes(a[0])) || b[1] - a[1] || a[0].localeCompare(b[0]),
    )
    .map(([value, count]) => ({ value, label: tagLabel(value), count }));
}

/** `post-apocalyptic` → `Post-apocalyptic`. */
function tagLabel(tag: string): string {
  return tag.charAt(0).toUpperCase() + tag.slice(1);
}

/** Tapping a finer chip turns it on, or off when it already is; other steps keep their choice. */
export function toggleChip(filter: LibraryFilter, chip: Pick<FinerChip, 'step' | 'value'>): LibraryFilter {
  const on = filter[chip.step] === chip.value;
  return { ...filter, [chip.step]: on ? undefined : chip.value };
}

/** Tags add up: each tap adds one more the pieces must carry, a second tap removes it. */
export function toggleTag(filter: LibraryFilter, tag: string): LibraryFilter {
  const chosen = filter.tags ?? [];
  return { ...filter, tags: chosen.includes(tag) ? chosen.filter((value) => value !== tag) : [...chosen, tag] };
}

/** Choosing another kind clears the finer chips, which belonged to the old kind. */
export function chooseGroup(filter: LibraryFilter, group: string): LibraryFilter {
  return { browse: filter.browse, query: filter.query, group: filter.group === group ? undefined : group };
}

/** Choosing another pack (browsing by set) clears the finer chips, which belonged to the old pack. */
export function choosePack(filter: LibraryFilter, pack: string): LibraryFilter {
  return { browse: filter.browse, query: filter.query, pack: filter.pack === pack ? undefined : pack };
}

/** Another way of browsing starts from all pieces again; only the search stays. */
export function chooseBrowse(filter: LibraryFilter, browse: BrowseBy): LibraryFilter {
  return { browse, query: filter.query };
}
