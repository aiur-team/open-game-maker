import { useEffect, useRef, useState, type RefObject } from 'react';

import { apiMediaProps } from '../../../lib/api/origin';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassButton, GlassOrb } from '../Glass';
import { GlassDialog } from '../GlassDialog';
import { GlassCheckbox } from '../GlassForms';
import { AssetBrowserAudioArt } from './AssetBrowserAudioArt';
import { AssetBrowserFacetRow } from './AssetBrowserFacetRow';
import './asset-browser-filter.css';
import type { AssetBrowserFacet, AssetBrowserImage, AssetBrowserPackFilter, AssetBrowserPackOption } from './types';

type LoadImages = AssetBrowserPackFilter['loadImages'];

/** Pictures with see-through edges stand on the sheet itself; solid ones keep a thin frame. */
function isOpaque(image: HTMLImageElement): boolean {
  const size = 32;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(image, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]! < 250) return false;
    return true;
  } catch {
    // A picture from another origin cannot be read; it stays unframed.
    return false;
  }
}

function PackThumbImage({ image, onError }: { image: AssetBrowserImage; onError(): void }) {
  const [opaque, setOpaque] = useState(false);
  return (
    <img
      {...apiMediaProps(image.src)}
      alt=""
      className={`asset-browser-image-${image.mode ?? 'cover'}`}
      data-opaque={opaque || undefined}
      onLoad={(event) => setOpaque(isOpaque(event.currentTarget))}
      onError={onError}
    />
  );
}

/**
 * One picture for a single match or a pack of one, two stacked for a pack with more: two of its pictures, or one twice,
 * or two blank cards (Kevin, 2027-01-01, #5174). Loads only when its row is on screen.
 */
function PackThumb({
  id,
  artKey,
  single,
  count,
  loadImages,
}: {
  id: string;
  artKey?: string;
  single: boolean;
  count?: number;
  loadImages?: LoadImages;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [images, setImages] = useState<readonly AssetBrowserImage[]>([]);
  const [failed, setFailed] = useState<ReadonlySet<string>>();
  useEffect(() => {
    const element = ref.current;
    if (!element || !loadImages) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [loadImages]);
  useEffect(() => {
    if (!visible || !loadImages) return;
    const controller = new AbortController();
    void loadImages(id, controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setImages(next);
      },
      () => {
        if (!controller.signal.aborted) setImages([]);
      },
    );
    return () => controller.abort();
  }, [id, loadImages, visible]);
  const pictures = images.filter(({ src }) => !failed?.has(src)).slice(0, single ? 1 : 2);
  const stack = !single && (count ?? pictures.length) > 1 && (pictures.length > 0 || !artKey);
  const shown = stack && pictures.length === 1 ? [pictures[0]!, pictures[0]!] : pictures;
  return (
    <span ref={ref} className="asset-browser-pack-thumb" data-stack={stack || undefined} aria-hidden="true">
      {!shown.length &&
        (stack ? (
          <>
            <i className="asset-browser-pack-blank" />
            <i className="asset-browser-pack-blank" />
          </>
        ) : artKey ? (
          <AssetBrowserAudioArt artKey={artKey} />
        ) : (
          <CatalogueIcon name="pack" />
        ))}
      {shown.map((image, index) => (
        <PackThumbImage
          key={`${index}:${image.src}`}
          image={image}
          onError={() => setFailed((current) => new Set(current).add(image.src))}
        />
      ))}
    </span>
  );
}

function PackChecks({
  filter,
  selected,
  short,
  single,
  className,
  onChange,
}: {
  filter: AssetBrowserPackFilter;
  selected: readonly string[];
  short?: boolean;
  single(option: AssetBrowserPackOption): boolean;
  className: string;
  onChange(selected: readonly string[]): void;
}) {
  return (
    <div className={className} role="group" aria-label={filter.label}>
      {filter.options.map((option) => {
        const checked = selected.includes(option.id);
        return (
          <GlassCheckbox
            key={option.id}
            className="asset-browser-pack-check"
            checked={checked}
            disabled={!checked && filter.max !== undefined && selected.length >= filter.max}
            onChange={() => onChange(checked ? selected.filter((id) => id !== option.id) : [...selected, option.id])}
            label={
              <span className="asset-browser-pack-check-label">
                <PackThumb
                  id={option.id}
                  artKey={option.artKey}
                  single={single(option)}
                  count={option.count}
                  loadImages={option.preview === false ? undefined : filter.loadImages}
                />
                <span className="asset-browser-pack-name">{(short && option.shortLabel) || option.label}</span>
                {option.count !== undefined && (
                  <span className="asset-browser-pack-count" aria-hidden="true">
                    {option.count}
                  </span>
                )}
              </span>
            }
          />
        );
      })}
    </div>
  );
}

const selectedPacks = (filter: AssetBrowserPackFilter) =>
  filter.options.filter((option) => option.selected).map(({ id }) => id);

/** Wide layouts: the packs stay in the left rail and narrow the results at once. */
export function AssetBrowserPackRail({ filter }: { filter: AssetBrowserPackFilter }) {
  const selected = selectedPacks(filter);
  return (
    <>
      {selected.length > 0 && (
        <GlassButton size="sm" className="asset-browser-filter-clear" onClick={() => filter.onChange([])}>
          Reset pack filter
        </GlassButton>
      )}
      <PackChecks
        filter={filter}
        selected={selected}
        single={(option) => option.selected}
        className="asset-browser-pack-checks"
        onChange={filter.onChange}
      />
    </>
  );
}

/** Phone layouts: the rail's own filters. Pack picks wait here until applied; closing keeps the filter as it was. */
export function AssetBrowserFilterSheet({
  packs,
  siblings,
  facet,
  trigger,
  onClose,
}: {
  packs?: AssetBrowserPackFilter;
  siblings?: AssetBrowserFacet;
  facet?: AssetBrowserFacet;
  trigger: RefObject<HTMLElement | null>;
  onClose(): void;
}) {
  const [draft, setDraft] = useState<readonly string[]>(() => (packs ? selectedPacks(packs) : []));
  useEffect(() => {
    // Turning the phone brings in the rail, which replaces this sheet along with the button that opened it.
    const close = () => {
      if (trigger.current && !trigger.current.getClientRects().length) onClose();
    };
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [onClose, trigger]);
  return (
    <GlassDialog
      title="Filter"
      placement="bottom"
      className="asset-browser-filter-sheet"
      backdropClassName="asset-browser-filter-scrim"
      closeOnBackdrop
      onClose={onClose}
      renderHeading={(title, id) => (
        <div className="asset-browser-filter-head">
          <h2 id={id}>{title}</h2>
          <GlassOrb size="sm" tone="quiet" aria-label="Close filters" onClick={onClose}>
            <CatalogueIcon name="close" size={20} />
          </GlassOrb>
        </div>
      )}
    >
      {siblings && (
        <AssetBrowserFacetRow
          categoryLabels
          facet={{
            ...siblings,
            options: siblings.options.map((option) => ({
              ...option,
              onClick: () => {
                option.onClick();
                onClose();
              },
            })),
          }}
        />
      )}
      {facet?.outer && <AssetBrowserFacetRow facet={facet} />}
      {packs && (
        <>
          <PackChecks
            filter={packs}
            selected={draft}
            short
            single={() => draft.length > 0}
            className="asset-browser-filter-list"
            onChange={setDraft}
          />
          <div className="asset-browser-filter-actions">
            <GlassButton labelStyle="body" onClick={() => setDraft([])}>
              Reset
            </GlassButton>
            <GlassButton
              tone="info"
              glow={false}
              aria-label="Apply filters"
              onClick={() => {
                packs.onChange(draft);
                onClose();
              }}
            >
              <CatalogueIcon name="check" size={22} />
            </GlassButton>
          </div>
        </>
      )}
    </GlassDialog>
  );
}

/** How many assets the picked packs leave in this view. */
export function AssetBrowserFilterResults({ filter }: { filter: AssetBrowserPackFilter }) {
  const { resultCount } = filter;
  if (!filter.options.some((option) => option.selected)) return null;
  return (
    <>
      <div className="asset-browser-filter-results" aria-live="polite">
        {resultCount !== undefined && `${resultCount.toLocaleString('en')} ${resultCount === 1 ? 'asset' : 'assets'}`}
      </div>
      {resultCount === 0 && (
        <div className="asset-browser-filter-empty">
          No assets match these packs. <span data-layout="sheet">Open the filter to reset it.</span>
          <span data-layout="rail">Reset the pack filter.</span>
        </div>
      )}
    </>
  );
}
