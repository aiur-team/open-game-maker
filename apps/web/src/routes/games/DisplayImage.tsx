import { Fragment, useEffect, useRef, useState, type CSSProperties, type RefObject, type SyntheticEvent } from 'react';
import { preload } from 'react-dom';
import type { ViewportId } from '@ogm/contracts';
import { apiMediaProps, apiResourceCredentials, apiResourceUrl } from '../../lib/api/origin';
import type { DisplayImage } from './types';

type Props = {
  image?: DisplayImage | null;
  variants?: Partial<Record<ViewportId, DisplayImage>>;
  src: string;
  className: string;
  sizes: string;
  /** `low`: load at once, behind everything else. */
  priority?: boolean | 'low';
  /** Paint the image's smallest variant behind it until it loads (opaque covers only). */
  placeholder?: boolean;
  /** Keep the art on screen until changed art has loaded (positioned layers: covers and list logos). */
  keepShown?: boolean;
  parallaxArt?: boolean;
};

type Layer = {
  className: string;
  onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void;
  imgRef?: RefObject<HTMLImageElement | null>;
  style?: CSSProperties;
};

const srcSet = (entries: DisplayImage['sources']['avif']) =>
  entries.map(({ path, width }) => `${apiResourceUrl(path)} ${width}w`).join(', ');

export function preloadDisplayImage(
  image: DisplayImage | null | undefined,
  src: string | null | undefined,
  sizes: string,
  variants?: Partial<Record<ViewportId, DisplayImage>>,
) {
  if (!src) return;
  if (variants) {
    let preloadedVariant = false;
    for (const viewport of [
      'phone-portrait',
      'phone-landscape',
      'tablet-portrait',
      'tablet-landscape',
      'desktop',
    ] as const) {
      const variant = variants[viewport];
      if (!variant) continue;
      preloadedVariant = true;
      const { src, crossOrigin } = apiMediaProps(variant.sources.avif[0]!.path);
      preload(src!, {
        as: 'image',
        crossOrigin,
        type: 'image/avif',
        imageSrcSet: srcSet(variant.sources.avif),
        imageSizes: sizes,
        media: viewportMedia[viewport],
        fetchPriority: 'high',
      });
    }
    if (preloadedVariant) return;
  }
  if (image) {
    const { src, crossOrigin } = apiMediaProps(image.sources.avif[0]!.path);
    preload(src!, {
      as: 'image',
      crossOrigin,
      type: 'image/avif',
      imageSrcSet: srcSet(image.sources.avif),
      imageSizes: sizes,
      fetchPriority: 'high',
    });
  } else preload(apiResourceUrl(src), { as: 'image', crossOrigin: apiResourceCredentials(src), fetchPriority: 'high' });
}

const viewportMedia: Record<ViewportId, string> = {
  'phone-portrait': '(max-width: 600px) and (orientation: portrait)',
  'phone-landscape': '(max-width: 1000px) and (orientation: landscape)',
  'tablet-portrait': '(min-width: 601px) and (max-width: 1000px) and (orientation: portrait)',
  'tablet-landscape': '(min-width: 1001px) and (max-width: 1439px) and (orientation: landscape)',
  desktop: '(min-width: 1440px)',
};

const formats = ['avif', 'webp', 'png'] as const;

// A list refresh or size change can point a card at different art. The art already on screen stays until the
// replacement has loaded and decoded, so a logo or cover never blanks out while it changes.
export function DisplayImage(props: Props) {
  const key = sourceKey(props);
  const [loaded, setLoaded] = useState<{ key: string; sizes: string; props: Props } | null>(null);
  const settled = loaded?.key === key;
  const resizing = Boolean(
    props.keepShown && hasResponsive(props) && loaded && settled && loaded.sizes !== props.sizes,
  );
  const holding = Boolean(props.keepShown && loaded && !settled);
  const imgRef = useRef<HTMLImageElement>(null);
  const preloadRef = useRef<HTMLImageElement>(null);
  const stateRef = useRef({ key, sizes: props.sizes, props, settled, mounted: true });
  stateRef.current.key = key;
  stateRef.current.sizes = props.sizes;
  stateRef.current.props = props;
  stateRef.current.settled = settled;
  useEffect(() => {
    stateRef.current.mounted = true;
    return () => {
      stateRef.current.mounted = false;
    };
  }, []);
  const settle = (img: HTMLImageElement, targetSizes: string) => {
    const { key: targetKey, props: targetProps } = stateRef.current;
    if (img.naturalWidth <= 0) return;
    const commit = () => {
      if (stateRef.current.mounted && stateRef.current.key === targetKey && stateRef.current.sizes === targetSizes) {
        setLoaded({ key: targetKey, sizes: targetSizes, props: targetProps });
      }
    };
    if (typeof img.decode === 'function') void img.decode().then(commit, commit);
    else commit();
  };
  useEffect(() => {
    const img = resizing ? preloadRef.current : imgRef.current;
    if (img?.complete && img.naturalWidth > 0 && (!stateRef.current.settled || resizing)) {
      settle(img, stateRef.current.sizes);
    }
  }, [key, props.sizes, settled, resizing]);
  const onLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    if (!settled) settle(event.currentTarget, stateRef.current.sizes);
  };
  const onPreload = (event: SyntheticEvent<HTMLImageElement>) => settle(event.currentTarget, stateRef.current.sizes);
  const tiny = props.placeholder && !settled ? smallest(props) : undefined;
  const style: CSSProperties | undefined =
    tiny || holding
      ? {
          ...(tiny
            ? {
                backgroundImage: `url("${apiResourceUrl(tiny)}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }
            : undefined),
          ...(holding ? { opacity: 0 } : undefined),
        }
      : undefined;
  const activeProps = resizing && loaded ? { ...props, sizes: loaded.sizes } : props;
  const current = renderImage(activeProps, { className: props.className, onLoad, imgRef, style });
  if (!props.keepShown) return current;
  // Keyed by source so size-only changes keep the same element while a hidden preloader decodes the new size.
  return (
    <>
      <Fragment key={key}>{current}</Fragment>
      {resizing && (
        <Fragment key={`${key}\n${props.sizes}`}>
          {renderImage(props, {
            className: `${props.className} is-preloading`,
            onLoad: onPreload,
            imgRef: preloadRef,
            style: { position: 'absolute', opacity: 0, pointerEvents: 'none' },
          })}
        </Fragment>
      )}
      {loaded && !settled && (
        <Fragment key={loaded.key}>
          {renderImage(loaded.props, { className: `${loaded.props.className} is-held` })}
        </Fragment>
      )}
    </>
  );
}

function hasResponsive({ image, variants }: Props): boolean {
  return Boolean(image || (variants && Object.keys(variants).length > 0));
}

function sourceKey({ image, variants, src }: Props): string {
  const first = (entry?: DisplayImage | null) => entry?.sources.webp[0]?.path ?? '';
  return [src, first(image), ...Object.values(variants ?? {}).map(first)].join(' ');
}

export function smallest({ image, variants }: Pick<Props, 'image' | 'variants'>): string | undefined {
  const source = image ?? Object.values(variants ?? {}).find(Boolean);
  return source?.sources.webp.reduce((best, entry) => (entry.width < best.width ? entry : best)).path;
}

const fetchPriority = (priority: Props['priority']) => (priority === 'low' ? 'low' : priority ? 'high' : 'auto');

function renderImage(
  { image, variants, src, sizes, priority = false, parallaxArt }: Props,
  { className, onLoad, imgRef, style }: Layer,
) {
  const art = parallaxArt ? '' : undefined;
  if (variants && Object.keys(variants).length > 0) {
    return (
      <picture className="game-display-picture">
        {(['phone-portrait', 'phone-landscape', 'tablet-portrait', 'tablet-landscape', 'desktop'] as const).flatMap(
          (viewport) => {
            const variant = variants[viewport];
            if (!variant) return [];
            return formats.flatMap((format) => {
              const entries = variant.sources[format];
              if (!entries.length) return [];
              return (
                <source
                  key={`${viewport}-${format}`}
                  media={viewportMedia[viewport]}
                  type={`image/${format}`}
                  srcSet={srcSet(entries)}
                  sizes={sizes}
                />
              );
            });
          },
        )}
        {image ? (
          <img
            ref={imgRef}
            className={className}
            onLoad={onLoad}
            style={style}
            {...apiMediaProps(image.sources.webp[0]!.path)}
            srcSet={srcSet(image.sources.webp)}
            sizes={sizes}
            width={image.width}
            height={image.height}
            alt=""
            data-parallax-art={art}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={fetchPriority(priority)}
          />
        ) : (
          <img
            ref={imgRef}
            className={className}
            onLoad={onLoad}
            style={style}
            {...apiMediaProps(src)}
            alt=""
            data-parallax-art={art}
            width={320}
            height={180}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={fetchPriority(priority)}
          />
        )}
      </picture>
    );
  }
  if (!image)
    return (
      <img
        ref={imgRef}
        className={className}
        onLoad={onLoad}
        style={style}
        {...apiMediaProps(src)}
        alt=""
        data-parallax-art={art}
        width={320}
        height={180}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={fetchPriority(priority)}
      />
    );
  return (
    <picture className="game-display-picture">
      <source type="image/avif" srcSet={srcSet(image.sources.avif)} sizes={sizes} />
      <source type="image/webp" srcSet={srcSet(image.sources.webp)} sizes={sizes} />
      <img
        ref={imgRef}
        className={className}
        onLoad={onLoad}
        style={style}
        {...apiMediaProps(image.sources.webp[0]!.path)}
        srcSet={srcSet(image.sources.webp)}
        sizes={sizes}
        width={image.width}
        height={image.height}
        alt=""
        data-parallax-art={art}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={fetchPriority(priority)}
      />
    </picture>
  );
}
