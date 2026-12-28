import { useEffect, useState } from 'react';

import { GlassButton } from '../Glass';
import { GlassReviewViewer } from '../GlassReviewCard';
import { MapPreview } from '../catalogue/MapPreview';
import {
  clearFullscreenHistoryMarker,
  hasFullscreenHistory,
  popFullscreenHistory,
  pushFullscreenHistory,
} from '../trailer-fullscreen';
import { BrowserImage } from './AssetBrowserCards';
import type { AssetBrowserImage } from './types';

/** A picture in the review window. A tap shows it full screen, where two fingers zoom it. */
export function AssetBrowserPicture({
  title,
  image,
  icon,
  artKey,
}: {
  title: string;
  image?: AssetBrowserImage;
  icon?: string;
  artKey?: string;
}) {
  const [failed, setFailed] = useState(false);
  /* The browser's history entry of the open viewer, so that Back closes it. */
  const [entry, setEntry] = useState<number>();

  useEffect(() => {
    if (entry === undefined) return;
    const onBack = () => {
      if (!hasFullscreenHistory(entry)) setEntry(undefined);
    };
    window.addEventListener('popstate', onBack);
    return () => {
      window.removeEventListener('popstate', onBack);
      clearFullscreenHistoryMarker(entry);
    };
  }, [entry]);

  const picture = <BrowserImage image={image} icon={icon} artKey={artKey} onError={() => setFailed(true)} />;
  if (!image || failed) return picture;
  const close = () => {
    if (entry !== undefined) popFullscreenHistory(entry);
    setEntry(undefined);
  };
  return (
    <>
      <GlassButton
        type="button"
        tone="ghost"
        embedded
        className="asset-browser-picture"
        aria-label={`Full screen, ${title}`}
        aria-haspopup="dialog"
        onClick={(event) => {
          // Safari does not focus a tapped button, and closing gives focus back to what had it.
          event.currentTarget.focus({ preventScroll: true });
          setEntry(pushFullscreenHistory());
        }}
      >
        {picture}
      </GlassButton>
      {entry !== undefined && (
        <GlassReviewViewer title={title} onClose={close} backdropClassName="asset-browser-picture-scrim">
          <div className="cat asset-browser-picture-stage">
            <MapPreview
              source={image.src2x ?? image.src}
              title={title}
              picture={{ pixelated: image.mode === 'pixel' }}
            />
          </div>
        </GlassReviewViewer>
      )}
    </>
  );
}
