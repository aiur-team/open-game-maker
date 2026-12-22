import { useState, type MouseEvent } from 'react';
import { CatalogueTileFrame, CatalogueTileImage } from '../Catalogue';
import { CatalogueIcon } from '../CatalogueIcon';
import { GlassOrb } from '../Glass';
import { AssetBrowserAudioArt } from './AssetBrowserAudioArt';
import { categoryTitle } from './category-title';
import { TrackWaveform } from './track-player';
import type {
  AssetBrowserCategory,
  AssetBrowserImage,
  AssetBrowserItem,
  AssetBrowserOpenReview,
  AssetBrowserReview,
  AssetBrowserWaveformLoader,
} from './types';
import './asset-browser.css';
import './asset-browser-card-orbs.css';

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

function BrowserMosaic({ images, onError }: { images: readonly AssetBrowserImage[]; onError?(source: string): void }) {
  return (
    <span className="asset-browser-mosaic" data-size={Math.min(images.length, 4)}>
      {images.slice(0, 4).map((image, index) => (
        <BrowserImage key={index} image={image} onError={onError && (() => onError(image.src))} />
      ))}
    </span>
  );
}

export function CatalogueScopeTile({
  title,
  subtitle,
  description,
  images,
  state,
  onClick,
}: {
  title: string;
  subtitle: string;
  description: string;
  images: readonly AssetBrowserImage[];
  state?: 'included' | 'excluded';
  onClick(): void;
}) {
  const [failed, setFailed] = useState<ReadonlySet<string>>();
  const valid = images.filter((image) => !failed?.has(image.src));
  const image = valid[0];
  const missing = (source: string) => setFailed((existing) => new Set(existing).add(source));
  return (
    <CatalogueTileFrame
      className="catalogue-scope-tile"
      title={title}
      subtitle={subtitle}
      aria-label={[title, description, state].filter(Boolean).join(', ')}
      aria-pressed={state === 'included'}
      data-scope-state={state}
      onClick={onClick}
      media={
        <>
          {valid.length > 1 ? (
            <BrowserMosaic images={valid} onError={missing} />
          ) : (
            <BrowserImage image={image} icon="pack" onError={image && (() => missing(image.src))} />
          )}
          <span
            className={`asset-browser-marker${state === 'included' ? ' is-selected' : state === 'excluded' ? ' is-disliked' : ''}`}
            aria-hidden="true"
          >
            <CatalogueIcon name={state === 'excluded' ? 'minus' : 'check'} size={16} />
          </span>
        </>
      }
    />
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
  loadWaveform,
  onOpen,
  onReview,
}: {
  category: AssetBrowserCategory;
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
  return (
    <div className="asset-browser-card-wrap">
      <CatalogueTileFrame
        aria-label={`${title}, ${category.count} assets`}
        title={title}
        subtitle={category.subtitle}
        className="asset-browser-category"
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
      {category.review && (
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
      {review.vote && <CatalogueIcon name={review.vote === 'want' ? 'like' : 'dislike'} size={16} />}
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

/** The circle always controls bulk selection. The card body opens the individual review. */
export function BrowserSelectionCircle({
  item,
  selected,
  review,
  onToggle,
  describedBy,
}: {
  item: AssetBrowserItem;
  selected: boolean;
  review: AssetBrowserReview;
  onToggle(): void;
  describedBy?: string;
}) {
  const { vote, note } = review;
  return (
    <GlassOrb
      className="asset-browser-review-circle"
      aria-label={`Select ${item.name}`}
      aria-describedby={describedBy}
      aria-pressed={selected}
      data-vote={vote}
      data-selected={selected || undefined}
      onClick={onToggle}
    >
      {(selected || vote) && (
        <CatalogueIcon name={selected ? 'check' : vote === 'want' ? 'like' : 'dislike'} size={16} />
      )}
      {note && <span className="asset-browser-review-note-dot" aria-hidden="true" />}
    </GlassOrb>
  );
}

const stateLabels = { allowed: undefined, unallowed: 'Not yet allowed', disliked: 'Disliked' };

export function BrowserAssetCard({
  item,
  selected,
  onToggle,
  onOpen,
  review,
  onReview,
}: {
  item: AssetBrowserItem;
  selected: boolean;
  onToggle(): void;
  onOpen?: () => void;
  review: AssetBrowserReview;
  onReview: AssetBrowserOpenReview;
}) {
  return (
    <div className="asset-browser-card-wrap">
      <CatalogueTileFrame
        title={item.name}
        subtitle={(item.state && stateLabels[item.state]) ?? item.pack ?? ''}
        aria-label={reviewLabel(review)}
        aria-haspopup="dialog"
        className="asset-browser-asset"
        data-asset-state={item.state}
        data-selected={selected || undefined}
        onClick={(event) => onReview({ ...review, onDetails: onOpen ?? review.onDetails }, event.currentTarget)}
        media={
          <>
            <BrowserImage image={itemImage(item)} icon={item.kind} artKey={itemArtKey(item)} />
            {item.ours && <span className="asset-browser-ours">Ours</span>}
          </>
        }
      />
      <BrowserSelectionCircle item={item} selected={selected} review={review} onToggle={onToggle} />
    </div>
  );
}
