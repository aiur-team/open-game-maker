import { useId, useLayoutEffect, useMemo, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { GlassOrb } from './Glass';
import { PreviewIcon } from './catalogue/PreviewIcon';
import { CatalogueIcon } from './CatalogueIcon';
import './catalogue.css';

export type LicenceKind = 'CC0' | 'OFL' | 'Credit' | 'In-game' | 'NoAI' | 'Reference' | 'Restricted';

const descriptions: Record<LicenceKind, string> = {
  CC0: 'CC0, free to use',
  OFL: 'SIL Open Font License, free to use',
  Credit: 'Credit the author',
  'In-game': 'Allowed in games',
  NoAI: 'No AI reference or vision input',
  Reference: 'Reference only, not in the game',
  Restricted: 'Not available for use in games',
};

export function LicenceBadge({ kind, className = 'catalogue-licence' }: { kind: LicenceKind; className?: string }) {
  return (
    <span className={className} aria-label={descriptions[kind]}>
      {kind !== 'CC0' && kind !== 'OFL' && <CatalogueIcon name={kind} size={12} />}
      {kind}
    </span>
  );
}

export function UsedInBadge({ count, unit = 'game' }: { count: number; unit?: 'game' | 'place' | 'pack' }) {
  if (count <= 0 && unit !== 'pack') return null;
  const label = `${count} ${unit}${count === 1 ? '' : 's'}`;
  return (
    <span
      className={`catalogue-used${unit === 'place' ? ' is-place' : ''}`}
      aria-label={unit === 'pack' ? label : `Used in ${label}`}
    >
      {unit === 'place' && <CatalogueIcon name="layers" size={12} />}
      {count}
    </span>
  );
}

export function CatalogueTileImage({
  src,
  srcSet,
  className,
  onError,
}: {
  src: string;
  srcSet?: string;
  className?: string;
  onError?: () => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const image = ref.current;
    if (!image) return;
    if (srcSet && image.getAttribute('srcset') !== srcSet) image.setAttribute('srcset', srcSet);
    if (image.getAttribute('src') !== src) image.setAttribute('src', src);
    return () => {
      image.removeAttribute('srcset');
      image.removeAttribute('src');
    };
  }, [src, srcSet]);
  return <img ref={ref} srcSet={srcSet} src={src} alt="" loading="lazy" className={className} onError={onError} />;
}

export function CatalogueTileFrame({
  title,
  subtitle,
  media,
  className,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string; subtitle?: string; media: ReactNode }) {
  return (
    <button {...button} type="button" className={['catalogue-tile', className].filter(Boolean).join(' ')}>
      <span className="catalogue-image">{media}</span>
      <span className="catalogue-name">{title}</span>
      {subtitle !== undefined && <span className="catalogue-pack">{subtitle}</span>}
    </button>
  );
}

export function AssetTile({
  title,
  pack,
  image,
  kind,
  licence,
  usedInCount,
  usedInUnit,
  selectionMarker,
  waveform,
  selected,
  ...button
}: {
  title: string;
  pack: string;
  image?: string;
  kind?: string | null;
  licence: LicenceKind;
  usedInCount?: number;
  usedInUnit?: 'game' | 'place' | 'pack';
  selectionMarker?: 'allowed' | 'selected' | 'empty';
  selected?: boolean;
  waveform?: { peaks: readonly number[]; progress: number };
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <CatalogueTileFrame
      {...button}
      className={selected ? 'is-selected' : undefined}
      data-kind={kind ?? undefined}
      aria-pressed={selected}
      aria-label={`${title}, ${pack}`}
      title={title}
      subtitle={pack}
      media={
        <>
          {waveform ? (
            <CatalogueWaveform peaks={waveform.peaks} progress={waveform.progress} />
          ) : image ? (
            <CatalogueTileImage key={image} src={image} />
          ) : (
            kind && (
              <span className="catalogue-image-fallback">
                <CatalogueIcon name={kind} size={40} />
              </span>
            )
          )}
          <LicenceBadge kind={licence} />
          {usedInCount !== undefined && <UsedInBadge count={usedInCount} unit={usedInUnit} />}
          {selectionMarker && (
            <span
              className={`catalogue-selection is-${selectionMarker}`}
              aria-label={
                selectionMarker === 'allowed'
                  ? 'Already allowed'
                  : selectionMarker === 'selected'
                    ? 'Selected'
                    : undefined
              }
            >
              {selectionMarker !== 'empty' && <CatalogueIcon name="check" size={16} />}
            </span>
          )}
        </>
      }
    />
  );
}

/** Preview a cached envelope without ever decoding the audio in the browser. */
export function CatalogueWaveform({
  peaks,
  progress = 0,
  className,
}: {
  peaks: readonly number[];
  progress?: number;
  className?: string;
}) {
  const clipId = useId();
  const waveformPath = useMemo(() => {
    if (!peaks.some((peak) => Number.isFinite(peak) && peak > 0)) return 'M0 25H100';
    const bars = 50;
    return Array.from({ length: bars }, (_, index) => {
      const start = Math.floor((index * peaks.length) / bars);
      const end = Math.max(start + 1, Math.floor(((index + 1) * peaks.length) / bars));
      const peak = Math.max(0, ...peaks.slice(start, end).filter(Number.isFinite));
      const height = Math.max(0.7, Math.min(1, peak) * 20);
      const x = index * 2 + 1;
      return `M${x} ${25 - height}V${25 + height}`;
    }).join(' ');
  }, [peaks]);
  const played = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return (
    <svg
      className={['catalogue-waveform', className].filter(Boolean).join(' ')}
      viewBox="0 0 100 50"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect width={played * 100} height="50" />
        </clipPath>
      </defs>
      <path d={waveformPath} className="catalogue-waveform-base" />
      <path d={waveformPath} clipPath={`url(#${clipId})`} />
    </svg>
  );
}

/** The card's separate play control preserves the tile's open action and keyboard focus. */
export function AudioAssetTile({
  peaks,
  progress = 0,
  playing = false,
  onPlay,
  ...tile
}: {
  peaks: readonly number[];
  progress?: number;
  playing?: boolean;
  onPlay?: () => void;
} & Parameters<typeof AssetTile>[0]) {
  return (
    <div className="catalogue-audio-tile">
      <AssetTile {...tile} waveform={{ peaks, progress }} />
      <GlassOrb
        className="catalogue-audio-play"
        aria-label={`${playing ? 'Pause' : 'Play'} ${tile.title}`}
        aria-pressed={playing}
        disabled={!onPlay}
        onClick={onPlay}
      >
        <PreviewIcon name={playing ? 'pause' : 'play'} />
      </GlassOrb>
    </div>
  );
}

export function CatalogueChip({
  children,
  selected,
  outlined,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  selected?: boolean;
  outlined?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      {...props}
      className={`catalogue-chip${className ? ` ${className}` : ''}`}
      data-outlined={outlined || undefined}
      aria-pressed={selected}
    >
      {children}
    </button>
  );
}
