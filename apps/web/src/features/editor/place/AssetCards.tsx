import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import { CatalogueIcon, CatalogueSearch, GlassBoardButton } from '../../../components/glass';
import { CatalogueTileImage } from '../../../components/glass/Catalogue';
import '../../../components/glass/glass-editor-place.css';
import { useOpenMap } from '../map/open-map';
import { EditorIcon, PanelChips, PanelTools, useEditorShell, type EditorPanelProps } from '../shell';
import { useApprovedAssets, useItemPictures } from './approved-assets';
import { useAttach } from './attach';
import { usePlaceCards, type PlaceCard } from './cards';
import { MoreAssets } from './MoreAssets';
import { usePlacing } from './placing';
import { usePlaceTarget } from './target';
import { useCardDrag } from './use-card-drag';

/** The list may be scrolled down, and stays where it is when something comes in above. */
const show = (notice: HTMLElement | null) => notice?.scrollIntoView?.({ block: 'nearest' });

/**
 * The cards of one chip (V2CellarArena, V2PlaceDrag): the game's own items, its approved assets, and the way to the rest
 * of the catalogue. Tap one to pick it, or carry it onto the canvas.
 */
export function AssetCards({ category, subcategory }: EditorPanelProps<'assets'>) {
  const { gameId, size, dragging } = useEditorShell();
  const attach = useAttach();
  const target = usePlaceTarget();
  const drag = useCardDrag(target);
  const [search, setSearch] = useState<string>();
  const words = useSettled(search?.trim() ?? '');
  const approved = useApprovedAssets(gameId, subcategory.catalogue, words);
  const pictures = useItemPictures(subcategory.items);
  const cards = usePlaceCards(category, subcategory, pictures, approved.assets, words);
  const picked = target?.card;

  return (
    <>
      <PanelTools>
        {attach && picked && !dragging ? (
          <GlassBoardButton
            className="gb round msg"
            aria-label="Attach to the chat"
            onClick={() => attach([picked.attachment])}
          >
            <CatalogueIcon name="message" size={18} />
          </GlassBoardButton>
        ) : null}
        <GlassBoardButton
          className="gb round"
          aria-label="Search assets"
          aria-pressed={search !== undefined}
          onClick={() => setSearch(search === undefined ? '' : undefined)}
        >
          <EditorIcon name="search" size={18} />
        </GlassBoardButton>
      </PanelTools>
      {subcategory.brush ? <Brush /> : null}
      {search === undefined ? null : (
        <SearchField value={search} onChange={setSearch} onClose={() => setSearch(undefined)} />
      )}
      {target?.error ? (
        <div className="set">
          <p role="alert">{target.error}</p>
        </div>
      ) : null}
      {target?.openScenes ? (
        <div ref={show} className="set">
          <p role="alert">
            Open a scene first.{' '}
            <GlassBoardButton className="gb" onClick={target.openScenes}>
              Open scenes
            </GlassBoardButton>
          </p>
        </div>
      ) : null}
      <div ref={drag.cards} className={size === 'desktop' ? 'tiles grid3' : 'tiles tray'}>
        {cards.map((card) => (
          <AssetCard
            key={card.id}
            card={card}
            picked={picked?.id === card.id}
            lifted={drag.lifted === card.id}
            disabled={!target?.ready}
            onPress={(event) => drag.press(card, event)}
            onClick={(event) => {
              if (!drag.tapped(event)) return;
              if (picked?.id === card.id) target?.putDown();
              else target?.pick(card);
            }}
          />
        ))}
        {approved.loading ? <LoadingCards count={size === 'desktop' ? 3 : 4} /> : null}
        {subcategory.catalogue ? (
          <MoreAssets path={subcategory.catalogue.path} packs={approved.packs} onAttach={attach} />
        ) : null}
      </div>
      <NextPage load={approved.more} />
      {approved.error ? (
        <div className="set">
          <p role="alert">
            {approved.error}{' '}
            <GlassBoardButton className="gb" onClick={approved.retry}>
              Retry
            </GlassBoardButton>
          </p>
        </div>
      ) : words && !cards.length && !approved.loading ? (
        <div className="set">
          <p>No assets found.</p>
        </div>
      ) : null}
    </>
  );
}

/** V2SceneFloors' brush. Only an open scene has cells to paint. */
function Brush() {
  const brush = usePlacing((placing) => placing.brush);
  const onMap = useOpenMap((open) => open.map !== undefined);
  return (
    <PanelChips>
      <GlassBoardButton
        className="gb round brush"
        aria-label="Brush"
        aria-pressed={onMap && brush === true}
        disabled={!onMap}
        onClick={() => usePlacing.setState({ brush: !brush })}
      >
        <EditorIcon name="brush" size={18} />
      </GlassBoardButton>
    </PanelChips>
  );
}

function AssetCard({
  card: { label, icon, attachment },
  picked,
  lifted,
  disabled,
  onPress,
  onClick,
}: {
  card: PlaceCard;
  picked: boolean;
  lifted: boolean;
  disabled: boolean;
  onPress(event: PointerEvent): void;
  onClick(event: MouseEvent): void;
}) {
  const { image, imageMode } = attachment;
  const [broken, setBroken] = useState<string>();
  return (
    <div className="ab-cell">
      <GlassBoardButton
        className={lifted ? 'tile ab-asset lift' : 'tile ab-asset'}
        aria-label={label}
        aria-pressed={picked && !lifted}
        disabled={disabled}
        onPointerDown={onPress}
        onClick={onClick}
      >
        <span className="im">
          {image && image !== broken ? (
            <CatalogueTileImage
              key={image}
              src={image}
              className={imageMode === 'pixel' ? 'px' : 'mdl'}
              onError={() => setBroken(image)}
            />
          ) : (
            <span className="more">
              <EditorIcon name={icon} size={28} />
            </span>
          )}
        </span>
        <span className="nm">{label}</span>
      </GlassBoardButton>
    </div>
  );
}

/** Where cards will be, while the first of them load. */
const LoadingCards = ({ count }: { count: number }) =>
  Array.from({ length: count }, (_, index) => (
    <div key={index} className="ab-cell" {...(index === 0 ? { role: 'status', 'aria-label': 'Loading assets' } : {})}>
      <span className="tile">
        <span className="im" />
      </span>
    </div>
  ));

/** Asks for the next page whenever the end of the cards is in sight. */
function NextPage({ load }: { load?: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const latest = useRef(load);
  latest.current = load;
  const waiting = load !== undefined;
  useEffect(() => {
    const element = end.current;
    if (!waiting || !element) return;
    if (typeof IntersectionObserver === 'undefined') {
      latest.current?.();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) latest.current?.();
      },
      { root: element.closest('.scr'), rootMargin: '200px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [waiting]);
  return <div ref={end} aria-hidden="true" />;
}

function SearchField({ value, onChange, onClose }: { value: string; onChange(value: string): void; onClose(): void }) {
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => field.current?.querySelector('input')?.focus(), []);
  return (
    <div
      ref={field}
      className="find"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
    >
      <CatalogueSearch
        value={value}
        onChange={onChange}
        searchLabel="Search assets"
        clearLabel="Clear the search"
        className="gf search"
        buttonClassName="fb ic"
        icon={<EditorIcon name="search" size={18} />}
      />
    </div>
  );
}

/** The value once typing has rested, so the catalogue is not asked on every key. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), 250);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
