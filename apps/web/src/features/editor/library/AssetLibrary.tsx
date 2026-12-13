import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { EditorLibrary, EditorLibraryItem, GameManifest } from '@ogm/contracts/browser';

import { Icon } from '../../../components/Icon';
import { GlassButton, GlassInput, GlassPane, GlassSegmented } from '../../../components/glass';
import { api } from '../../../lib/api/client';
import {
  chooseBrowse,
  chooseGroup,
  choosePack,
  filterLibrary,
  finerChips,
  tagChips,
  toggleChip,
  toggleTag,
  type BrowseBy,
  type LibraryFilter,
  type SearchableLibraryItem,
} from './library-filter';
import './asset-library.css';

/** Where a piece was dropped or tapped, in page coordinates over the game; the map maker turns it into a cell. */
export type PlacePoint = { clientX: number; clientY: number };

const GROUP_ICONS: Record<string, string> = {
  ground: 'ground',
  fences: 'fence',
  walls: 'wall',
  doors: 'door',
  roofs: 'roof',
  nature: 'tree',
  props: 'chest',
  characters: 'person',
  effects: 'sparkle',
};
const BROWSE: { value: BrowseBy; label: string }[] = [
  { value: 'type', label: 'Type' },
  { value: 'set', label: 'Set' },
  { value: 'tags', label: 'Tags' },
];
/** A press that moves this far is a drag, not a tap. */
const DRAG_PX = 6;
const GAP = 8;
const LABEL_H = 22;
const OVERSCAN_ROWS = 2;
/** Pictures wait until the grid stops for this long, so a fling past thousands of pieces requests none of them. */
const SETTLE_MS = 120;
/** Pictures already shown once appear at once when scrolled back to. */
const shownPictures = new Set<string>();

const EMPTY: EditorLibrary = { groups: [], packs: [], items: [] };

/** The sheet sits on the edit page: an answer it cannot read hides the sheet instead of breaking the page. */
function libraryOrEmpty(value: unknown): EditorLibrary {
  const library = value as Partial<EditorLibrary> | null;
  return library && [library.groups, library.packs, library.items].every(Array.isArray)
    ? (library as EditorLibrary)
    : EMPTY;
}

export function libraryThumbUrl(gameId: string, card: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/editor/library/thumb?card=${encodeURIComponent(card)}`;
}

export function useEditorAssetLibrary(gameId: string, enabled = true) {
  return useQuery({
    queryKey: ['editor', 'library', gameId],
    queryFn: () => api<unknown>(`/games/${encodeURIComponent(gameId)}/editor/library`).then(libraryOrEmpty),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * The map maker's asset library (Kevin's approved browse sheet, #1191 direction A): search, kind chips, finer chips and
 * labelled thumbnails. Drag a piece onto the game with a mouse; on a phone, tap a piece to arm it, then tap the game.
 * `onPlace` hands the piece and the point to the editor (#1209), which owns snapping and the scene document.
 */
export function AssetLibrary({
  gameId,
  onPlace,
  picks,
}: {
  gameId: string;
  onPlace?(asset: string, point: PlacePoint): void;
  /** Search is already open and hosted by the editor's picks sheet. */
  picks?: { query: string; palette?: GameManifest['palette']; onPickPrefab?(prefab: string): void };
}) {
  const library = useEditorAssetLibrary(gameId);
  const [expanded, setOpen] = useState(false);
  const open = picks !== undefined || expanded;
  const [filter, setFilter] = useState<LibraryFilter>({ query: picks?.query ?? '' });
  const [armed, setArmed] = useState<string>();
  const [drag, setDrag] = useState<{ id: string; x: number; y: number }>();
  const sheet = useRef<HTMLDivElement>(null);
  const targetPressed = useRef(false);
  const catalogue = library.data;
  const pickPrefab = picks?.onPickPrefab;
  const palette = pickPrefab || (!library.isPending && !catalogue?.items.length) ? picks?.palette : undefined;
  const native = useMemo(() => {
    if (!palette?.items.length) return undefined;
    const groups = new Map(catalogue?.groups.map((group) => [group.id, group]));
    for (const { id, label, kind } of palette.categories) {
      if (kind === 'items' && !groups.has(id)) groups.set(id, { id, label });
    }
    const byAssetId = new Map(catalogue?.items.map((item) => [item.id, item]));
    const linked = new Set<string>();
    const prefabs = new Map<string, { prefab: string; thumbnail?: string }>();
    const nativeItems = palette.items.map(
      ({ prefab, label, category, tag, thumbnail, assetId }): SearchableLibraryItem => {
        const id = `prefab:${prefab}`;
        const card = typeof assetId === 'string' ? byAssetId.get(assetId) : undefined;
        if (card) linked.add(card.id);
        prefabs.set(id, { prefab, thumbnail: thumbnail ?? (card && libraryThumbUrl(gameId, card.id)) });
        return {
          ...card,
          id,
          label,
          searchLabel: card?.label,
          group: card?.group ?? category,
          pack: card?.pack ?? '',
          tag: card?.tag ?? tag ?? label,
          tags: tag ? [...(card?.tags ?? []), tag] : card?.tags,
        };
      },
    );
    const items = [...nativeItems, ...(catalogue?.items.filter((item) => !linked.has(item.id)) ?? [])];
    const usedGroups = new Set(items.map((item) => item.group));
    const data: EditorLibrary = {
      ...catalogue,
      groups: [...groups.values()].filter((group) => usedGroups.has(group.id)),
      packs: catalogue?.packs ?? [],
      items,
    };
    return { data, prefabs };
  }, [catalogue, gameId, palette]);
  const data = native?.data ?? catalogue;
  const shown = useMemo(() => (data ? filterLibrary(data, filter) : []), [data, filter]);
  const browse = filter.browse ?? 'type';
  const chips = useMemo(() => (data ? finerChips(data, filter) : []), [data, filter]);
  const tags = useMemo(() => (data && browse === 'tags' ? tagChips(data, filter) : []), [data, browse, filter]);
  const armedItem = armed ? data?.items.find((item) => item.id === armed) : undefined;

  useEffect(() => {
    if (!filter.group || !data || data.groups.some(({ id }) => id === filter.group)) return;
    // Catalogue data can move the last native item in a selected kind into the catalogue's kind.
    setFilter({ browse: filter.browse, query: filter.query, pack: browse === 'set' ? filter.pack : undefined });
  }, [browse, data, filter]);

  useEffect(() => {
    if (!armed) return;
    const disarm = (event: KeyboardEvent) => event.key === 'Escape' && setArmed(undefined);
    window.addEventListener('keydown', disarm);
    return () => window.removeEventListener('keydown', disarm);
  }, [armed]);

  if (!picks && (!data || data.items.length === 0)) return null;

  const libraryData = data ?? EMPTY;

  /** A drop counts only over the game, never over the sheet itself. */
  const overGame = (x: number, y: number) => {
    const frame = sheet.current?.closest('.game-stage')?.querySelector('.game-frame');
    const box = frame?.getBoundingClientRect();
    const own = sheet.current?.getBoundingClientRect();
    if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
    return !own || x < own.left || x > own.right || y < own.top || y > own.bottom;
  };

  const content = (
    <>
      <label className="asset-library-search">
        <Icon name="search" />
        <GlassInput
          type="search"
          aria-label="Search"
          placeholder={picks ? 'Search' : undefined}
          value={filter.query}
          onFocus={() => setOpen(true)}
          onChange={(event) => setFilter({ ...filter, query: event.target.value })}
        />
        <span className="asset-library-count">{shown.length.toLocaleString('en')}</span>
      </label>
      {picks && !native && (library.isPending || library.isError) && (
        <p role={library.isError ? 'alert' : 'status'}>
          {library.isError ? 'Could not load assets.' : 'Loading assets…'}
        </p>
      )}
      {open ? (
        <GlassSegmented
          label="Browse by"
          value={browse}
          options={BROWSE}
          onValueChange={(value) => setFilter(chooseBrowse(filter, value as BrowseBy))}
        />
      ) : null}
      {browse === 'type' ? (
        <div className="asset-library-chips" role="group" aria-label="Kinds">
          {libraryData.groups.map((group) => (
            <GlassButton
              key={group.id}
              size="sm"
              className="asset-library-chip"
              pressed={filter.group === group.id}
              onClick={() => {
                setFilter(chooseGroup(filter, group.id));
                setOpen(true);
              }}
            >
              <Icon name={GROUP_ICONS[group.id] ?? 'chest'} />
              {group.label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      {browse === 'set' ? (
        <div className="asset-library-chips" role="group" aria-label="Sets">
          {libraryData.packs.map((pack) => (
            <GlassButton
              key={pack.id}
              size="sm"
              className="asset-library-chip"
              pressed={filter.pack === pack.id}
              onClick={() => {
                setFilter(choosePack(filter, pack.id));
                setOpen(true);
              }}
            >
              {pack.label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      {browse === 'tags' && tags.length > 0 ? (
        <div className="asset-library-chips" role="group" aria-label="Tags">
          {tags.map((tag) => (
            <GlassButton
              key={tag.value}
              size="sm"
              className="asset-library-chip"
              pressed={filter.tags?.includes(tag.value) ?? false}
              onClick={() => setFilter(toggleTag(filter, tag.value))}
            >
              {tag.label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      {open && chips.length > 0 ? (
        <div className="asset-library-chips is-finer" role="group" aria-label="Filters">
          {chips.map((chip) => (
            <GlassButton
              key={`${chip.step}:${chip.value}`}
              size="sm"
              className={`asset-library-chip is-${chip.step}`}
              pressed={filter[chip.step] === chip.value}
              onClick={() => setFilter(toggleChip(filter, chip))}
            >
              {chip.label}
            </GlassButton>
          ))}
        </div>
      ) : null}
      {open ? (
        <LibraryGrid
          items={shown}
          armed={armed}
          getThumbnail={(id) => {
            const item = native?.prefabs.get(id);
            return item ? item.thumbnail : libraryThumbUrl(gameId, id);
          }}
          getSelection={(id) => {
            const item = native?.prefabs.get(id);
            return item && pickPrefab ? () => pickPrefab(item.prefab) : undefined;
          }}
          onArm={(id, touch) => {
            setArmed((current) => (current === id ? undefined : id));
            targetPressed.current = false;
            /* On a phone the sheet covers the game: get it out of the way so the next tap can place. */
            if (touch && onPlace) setOpen(false);
          }}
          onDrag={setDrag}
          onDrop={(id, x, y) => {
            setDrag(undefined);
            if (overGame(x, y)) onPlace?.(id, { clientX: x, clientY: y });
          }}
        />
      ) : null}
    </>
  );

  if (picks) return <div className="editor-picks-content">{content}</div>;

  return (
    <div className="asset-library-layer">
      {armedItem && onPlace ? (
        <GlassButton
          className="asset-library-target"
          embedded
          aria-label={`Place ${armedItem.label}`}
          /* Only a press that starts here places: the tap that armed the piece must not land as a place. */
          onPointerDown={() => (targetPressed.current = true)}
          onClick={(event) => {
            if (!targetPressed.current && event.detail !== 0) return;
            targetPressed.current = false;
            onPlace(armedItem.id, { clientX: event.clientX, clientY: event.clientY });
          }}
        />
      ) : null}
      <GlassPane
        strong
        role="region"
        ref={sheet}
        className={open ? 'asset-library is-open' : 'asset-library'}
        aria-label="Library"
      >
        <GlassButton
          className="asset-library-handle"
          embedded
          aria-label="Library"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        />
        {content}
      </GlassPane>
      {drag ? (
        <img
          className="asset-library-ghost"
          src={libraryThumbUrl(gameId, drag.id)}
          alt=""
          style={{ left: drag.x, top: drag.y }}
        />
      ) : null}
    </div>
  );
}

type Press = { id: string; pointerId: number; x: number; y: number; dragging: boolean; touch: boolean };

/** A windowed grid: only the rows in view (and a few either side) are in the page, so thousands of pieces scroll. */
function LibraryGrid({
  items,
  armed,
  getThumbnail,
  getSelection,
  onArm,
  onDrag,
  onDrop,
}: {
  items: readonly EditorLibraryItem[];
  armed?: string;
  getThumbnail(id: string): string | undefined;
  getSelection(id: string): (() => void) | undefined;
  onArm(id: string, touch: boolean): void;
  onDrag(drag: { id: string; x: number; y: number } | undefined): void;
  onDrop(id: string, x: number, y: number): void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const press = useRef<Press | undefined>(undefined);
  const [view, setView] = useState({ width: 0, height: 0, top: 0 });
  const [settled, setSettled] = useState(true);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setView({ width: element.clientWidth, height: element.clientHeight, top: element.scrollTop });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, []);
  useEffect(() => {
    scroller.current?.scrollTo?.({ top: 0 });
  }, [items]);
  /* A drag whose tile leaves the page (the list changed or the sheet closed) must not leave its ghost behind. */
  useEffect(
    () => () => {
      if (press.current?.dragging) onDrag(undefined);
    },
    [onDrag],
  );

  const columns = Math.min(8, Math.max(4, Math.floor(view.width / 140)));
  const tile = view.width > 0 ? (view.width - GAP * (columns - 1)) / columns : 0;
  const picture = Math.min(tile * 0.9, 96);
  const rowHeight = picture + LABEL_H + GAP;
  const rows = Math.ceil(items.length / columns);
  const first = rowHeight > 0 ? Math.max(0, Math.floor(view.top / rowHeight) - OVERSCAN_ROWS) : 0;
  const last = rowHeight > 0 ? Math.min(rows, Math.ceil((view.top + view.height) / rowHeight) + OVERSCAN_ROWS) : 0;
  const visible = items.slice(first * columns, last * columns);

  const down = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (event.button !== 0) return;
    press.current = {
      id,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      dragging: false,
      touch: event.pointerType !== 'mouse',
    };
    /* Mouse drags keep their events even over the game's iframe; touch keeps the grid scrollable. */
    if (event.pointerType === 'mouse') event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = press.current;
    if (!current || current.touch || current.pointerId !== event.pointerId) return;
    if (!current.dragging && Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_PX) return;
    current.dragging = true;
    onDrag({ id: current.id, x: event.clientX, y: event.clientY });
  };
  const up = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = press.current;
    press.current = undefined;
    if (!current || current.pointerId !== event.pointerId) return;
    if (current.dragging) onDrop(current.id, event.clientX, event.clientY);
    else onArm(current.id, current.touch);
  };
  const cancel = () => {
    if (press.current?.dragging) onDrag(undefined);
    press.current = undefined;
  };

  return (
    <div
      ref={scroller}
      className="asset-library-grid"
      onScroll={(event) => {
        setSettled(false);
        clearTimeout(settle.current);
        settle.current = setTimeout(() => setSettled(true), SETTLE_MS);
        /* Re-render only when another row comes into view, not on every scrolled pixel. */
        const top = rowHeight > 0 ? Math.floor(event.currentTarget.scrollTop / rowHeight) * rowHeight : 0;
        setView((current) => (current.top === top ? current : { ...current, top }));
      }}
    >
      <div style={{ height: rows * rowHeight, position: 'relative' }}>
        {visible.map((item, offset) => {
          const index = first * columns + offset;
          const pictureUrl = getThumbnail(item.id);
          const select = getSelection(item.id);
          return (
            <button
              key={item.id}
              className="asset-library-item"
              type="button"
              aria-label={item.label}
              aria-pressed={armed === item.id}
              style={{
                left: (index % columns) * (tile + GAP),
                top: Math.floor(index / columns) * rowHeight,
                width: tile,
              }}
              onPointerDown={(event) => {
                if (!select) down(event, item.id);
              }}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
              onClick={(event) => {
                /* Keyboard and assistive taps arrive as clicks with no pointer press. */
                if (select) select();
                else if (event.detail === 0) onArm(item.id, false);
              }}
            >
              <span className="asset-library-picture" style={{ height: picture }}>
                {pictureUrl && (
                  <img
                    key={pictureUrl}
                    src={settled || shownPictures.has(pictureUrl) ? pictureUrl : undefined}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    /* A piece whose picture is missing keeps its label on an empty tile, not a broken image. */
                    onError={(event) => (event.currentTarget.hidden = true)}
                    onLoad={() => shownPictures.add(pictureUrl)}
                  />
                )}
              </span>
              <span className="asset-library-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
