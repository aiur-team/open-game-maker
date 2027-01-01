import { useId, useLayoutEffect, useMemo, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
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

export function UsedInBadge({ count, unit = 'game' }: { count: number; unit?: 'game' | 'place' }) {
  if (count <= 0) return null;
  return (
    <span
      className={`catalogue-used${unit === 'place' ? ' is-place' : ''}`}
      aria-label={`Used in ${count} ${unit}${count === 1 ? '' : 's'}`}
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
  opens,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  title: string;
  subtitle?: ReactNode;
  media: ReactNode;
  /** Set where a tap leads to more tiles. */
  opens?: boolean;
}) {
  return (
    <button {...button} type="button" className={['catalogue-tile', className].filter(Boolean).join(' ')}>
      <span className="catalogue-image">{media}</span>
      {opens ? (
        <span className="catalogue-name catalogue-name-opens">
          <span>{title}</span>
          <CatalogueIcon name="chevronRight" size={12} asDrawn />
        </span>
      ) : (
        <span className="catalogue-name">{title}</span>
      )}
      {subtitle !== undefined && <span className="catalogue-pack">{subtitle}</span>}
    </button>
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
    // Never more bars than there are peaks: repeating some of them would bend the wave.
    const bars = Math.min(50, peaks.length);
    return Array.from({ length: bars }, (_, index) => {
      const start = Math.floor((index * peaks.length) / bars);
      const end = Math.max(start + 1, Math.floor(((index + 1) * peaks.length) / bars));
      const peak = Math.max(0, ...peaks.slice(start, end).filter(Number.isFinite));
      const height = Math.max(0.7, Math.min(1, peak) * 20);
      const x = bars > 1 ? 1 + (index * 98) / (bars - 1) : 50;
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
