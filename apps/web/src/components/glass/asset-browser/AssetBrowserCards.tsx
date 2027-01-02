import { use, useState, type MouseEvent } from 'react';
import { CatalogueTileFrame, CatalogueTileImage } from '../Catalogue';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassOrb } from '../Glass';
import { AssetBrowserAudioArt } from './AssetBrowserAudioArt';
import { AssetBrowserCarryContext } from './carry';
import { categoryTitle } from './category-title';
import { TrackWaveform } from './track-player';
import type {
  AssetBrowserCategory,
  AssetBrowserImage,
  AssetBrowserItem,
  AssetBrowserOpenReview,
  AssetBrowserReview,
  AssetBrowserVote,
  AssetBrowserWaveformLoader,
} from './types';
import './asset-browser.css';
import './asset-browser-board.css';
import './asset-browser-card-orbs.css';
import './asset-browser-bulk.css';
import './asset-browser-stack.css';

export function BrowserImage({
  image,
  icon = 'art',
  artKey,
  onError,
}: {
  image?: AssetBrowserImage;
  icon?: string;
  /** Set for audio, which gets generated art when its cover is missing. */
  artKey?: string;
  onError?: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  if (artKey && (!image || image.src === failed)) return <AssetBrowserAudioArt artKey={artKey} />;
  if (!image) {
    return (
      <span className="catalogue-image-fallback">
        <CatalogueIcon name={icon} size={30} />
      </span>
    );
  }
  const srcSet = image.src2x ? `${image.src} 1x, ${image.src2x} 2x` : undefined;
  return (
    <CatalogueTileImage
      key={image.src}
      src={image.src}
      srcSet={srcSet}
      className={`asset-browser-image-${image.mode ?? 'cover'}`}
      onError={() => {
        setFailed(image.src);
        onError?.();
      }}
    />
  );
}

export function BrowserMosaic({
  images,
  onError,
}: {
  images: readonly AssetBrowserImage[];
  onError?(source: string): void;
}) {
  return (
    <span className="asset-browser-mosaic" data-size={Math.min(images.length, 4)}>
      {images.slice(0, 4).map((image, index) => (
        <BrowserImage key={index} image={image} onError={onError && (() => onError(image.src))} />
      ))}
    </span>
  );
}

export function itemImage(item: AssetBrowserItem): AssetBrowserImage | undefined {
  return item.image ? { src: item.image, mode: item.imageMode } : undefined;
}

export function itemArtKey(item: AssetBrowserItem): string | undefined {
  return item.audio || item.categoryPath?.[0] === 'audio' ? (item.packId ?? item.id) : undefined;
}

export function BrowserCategoryCard({
  category,
  bulk,
  loadWaveform,
  onOpen,
  onReview,
}: {
  category: AssetBrowserCategory;
  /** The corner checks what the category holds instead of rating it. */
  bulk?: boolean;
  loadWaveform?: AssetBrowserWaveformLoader;
  onOpen(event: MouseEvent<HTMLButtonElement>): void;
  onReview: AssetBrowserOpenReview;
}) {
  const samples = category.images ?? [];
  const [failedThumbnail, setFailedThumbnail] = useState<string>();
  const revision = category.thumbnailRevision;
  const [failures, setFailures] = useState<{ revision: typeof revision; images: ReadonlySet<string> }>();
  const failedImages = failures?.revision === revision ? failures?.images : undefined;
  const missing = (source: string) =>
    setFailures((existing) => ({
      revision,
      images: new Set(existing && existing.revision === revision ? existing.images : undefined).add(source),
    }));
  const thumbnail = category.thumbnail;
  const thumbnailKey = thumbnail && `${thumbnail.src} ${thumbnail.src2x ?? ''} ${category.thumbnailRevision ?? ''}`;
  // Different tracks or sprites may share the same source artwork.
  const valid = samples.filter((sample) => !failedImages?.has(sample.src));
  const images = category.varied ? [...new Map(valid.map((sample) => [sample.src, sample])).values()] : valid;
  const thumb = category.thumb && !failedImages?.has(category.thumb.src) ? category.thumb : undefined;
  const mosaic = category.varied
    ? images.length > 1
    : !thumb && !category.audio && category.count > 4 && images.length >= 4;
  const image = thumb ?? images[0];
  const title = categoryTitle(category.label);
  const selection = bulk ? category.selection : undefined;
  return (
    <div className="asset-browser-card-wrap" data-opens data-one={category.count === 1 || undefined}>
      <CatalogueTileFrame
        aria-label={`${title}, ${category.count} assets`}
        title={title}
        subtitle={category.subtitle}
        className="asset-browser-category"
        opens
        data-selected={selection?.state === true || undefined}
        onClick={onOpen}
        media={
          <>
            {thumbnail && thumbnailKey !== failedThumbnail ? (
              <BrowserImage
                key={thumbnailKey}
                image={thumbnail}
                icon={category.icon}
                onError={() => setFailedThumbnail(thumbnailKey)}
              />
            ) : category.thumbnailPending ? (
              <BrowserImage icon={category.icon} artKey={category.artKey} />
            ) : mosaic ? (
              <BrowserMosaic key={revision} images={images} onError={missing} />
            ) : (
              <BrowserImage
                key={`${revision}:${image?.src ?? ''}`}
                image={image}
                icon={category.icon}
                artKey={category.artKey}
                onError={image && (() => missing(image.src))}
              />
            )}
            {category.audio && (
              <span className="asset-browser-category-wave">
                <TrackWaveform item={category} loadWaveform={loadWaveform} className="" />
              </span>
            )}
            <span className="asset-browser-child-count">{category.count}</span>
          </>
        }
      />
      {selection && (
        <SelectAllCircle
          title={title}
          selected={selection.state}
          selecting={selection.selecting}
          review={category.review}
          onToggle={selection.onToggle}
        />
      )}
      {!selection && category.review && (
        <BrowserReviewCircle
          review={{ ...category.review, title: categoryTitle(category.review.title) }}
          onOpen={onReview}
        />
      )}
    </div>
  );
}

export function reviewLabel(review: AssetBrowserReview, action = `Review ${review.title}`) {
  const result = review.vote === 'want' ? 'thumbs up' : review.vote === 'avoid' ? 'thumbs down' : undefined;
  return [action, result, review.note && 'has a note'].filter(Boolean).join(', ');
}

function ReviewIcon({ vote }: { vote?: AssetBrowserVote }) {
  return <CatalogueIcon name={vote === 'want' ? 'like' : vote ? 'dislike' : 'review'} size={16} asDrawn />;
}

/** Shows the thumb that was given, or a message where one can be: an empty circle would read as a checkbox. */
export function BrowserReviewCircle({
  id,
  action,
  review,
  onOpen,
}: {
  id?: string;
  /** What it does, where that is not reviewing the one thing it sits on. */
  action?: string;
  review: AssetBrowserReview;
  onOpen: AssetBrowserOpenReview;
}) {
  return (
    <GlassOrb
      id={id}
      className="asset-browser-review-circle"
      aria-label={reviewLabel(review, action)}
      aria-haspopup="dialog"
      data-vote={review.vote}
      onClick={(event) => onOpen(review, event.currentTarget)}
    >
      <ReviewIcon vote={review.vote} />
      {review.note && <span className="asset-browser-review-note-dot" aria-hidden="true" />}
    </GlassOrb>
  );
}

const reviewIcons = { up: 'like', down: 'dislike', notes: 'message' };

/** One count of the reviews given so far, beside its icon. The group around it says the counts in words. */
export function BrowserReviewCount({ of, count }: { of: keyof typeof reviewIcons; count: number }) {
  return (
    <span data-rating={of} aria-hidden="true">
      <CatalogueIcon name={reviewIcons[of]} size={16} />
      {count}
    </span>
  );
}

/** The round checkbox of a bulk selection. Until it is checked it keeps the thumb that was given. */
export function BrowserCheckCircle({
  id,
  className = '',
  label,
  checked,
  busy,
  review,
  describedBy,
  onToggle,
}: {
  id?: string;
  className?: string;
  label: string;
  checked: boolean | 'mixed';
  busy?: boolean;
  review?: AssetBrowserReview;
  describedBy?: string;
  onToggle(): void;
}) {
  const vote = checked ? undefined : review?.vote;
  return (
    <GlassOrb
      id={id}
      className={`asset-browser-review-circle asset-browser-check ${className}`}
      role="checkbox"
      aria-label={review ? reviewLabel(review, label) : label}
      aria-describedby={describedBy}
      aria-checked={checked}
      aria-busy={busy || undefined}
      disabled={busy}
      data-vote={vote}
      onClick={onToggle}
    >
      {checked && <CatalogueIcon name={checked === true ? 'check' : 'minus'} size={16} />}
      {vote && <ReviewIcon vote={vote} />}
      {review?.note && <span className="asset-browser-review-note-dot" aria-hidden="true" />}
    </GlassOrb>
  );
}

/** One circle for a whole category, album or view. */
export function SelectAllCircle({
  title,
  selected = false,
  selecting,
  ...circle
}: {
  id?: string;
  title: string;
  selected?: boolean | 'mixed';
  selecting?: boolean;
  review?: AssetBrowserReview;
  onToggle(): void;
}) {
  return (
    <BrowserCheckCircle
      {...circle}
      className="asset-browser-select-all"
      label={`Select all of ${title}`}
      checked={selected}
      busy={selecting}
    />
  );
}

/** An asset's corner: it opens the asset's review, or checks the asset while several are being selected. */
export function BrowserAssetCircle({
  item,
  bulk,
  selected,
  review,
  describedBy,
  onToggle,
  onReview,
}: {
  item: AssetBrowserItem;
  bulk?: boolean;
  selected: boolean;
  review: AssetBrowserReview;
  describedBy?: string;
  onToggle(): void;
  onReview: AssetBrowserOpenReview;
}) {
  return bulk ? (
    <BrowserCheckCircle
      label={`Select ${item.name}`}
      checked={selected}
      review={review}
      describedBy={describedBy}
      onToggle={onToggle}
    />
  ) : (
    // Not the name of the picture beside it, which opens the same window.
    <BrowserReviewCircle action={`Rate ${item.name}`} review={review} onOpen={onReview} />
  );
}

const stateLabels = { allowed: undefined, unallowed: 'Not yet allowed', disliked: 'Disliked' };

const packCaption = ({ pack = '', packShort }: AssetBrowserItem) =>
  packShort === undefined || packShort === pack ? (
    pack
  ) : (
    <>
      <span data-layout="sheet">{packShort}</span>
      <span data-layout="rail">{pack}</span>
    </>
  );

export function BrowserAssetCard({
  item,
  bulk,
  selected,
  onToggle,
  onOpen,
  review,
  onReview,
}: {
  item: AssetBrowserItem;
  bulk?: boolean;
  selected: boolean;
  onToggle(): void;
  onOpen?: () => void;
  review: AssetBrowserReview;
  onReview: AssetBrowserOpenReview;
}) {
  const carry = use(AssetBrowserCarryContext);
  const details = { ...review, onDetails: onOpen ?? review.onDetails };
  return (
    <div className="asset-browser-card-wrap">
      <CatalogueTileFrame
        title={item.name}
        subtitle={(item.state && stateLabels[item.state]) ?? packCaption(item)}
        aria-label={reviewLabel(review)}
        aria-haspopup="dialog"
        className="asset-browser-asset"
        data-asset-state={item.state}
        data-selected={selected || undefined}
        onPointerDown={carry && ((event) => carry.press(item, event))}
        onDragStart={carry && ((event) => event.preventDefault())}
        onClick={(event) => (carry?.tapped(event) ?? true) && onReview(details, event.currentTarget)}
        media={
          <>
            <BrowserImage image={itemImage(item)} icon={item.kind} artKey={itemArtKey(item)} />
            {item.ours && <span className="asset-browser-ours">Ours</span>}
          </>
        }
      />
      <BrowserAssetCircle
        item={item}
        bulk={bulk}
        selected={selected}
        review={details}
        onToggle={onToggle}
        onReview={onReview}
      />
    </div>
  );
}
