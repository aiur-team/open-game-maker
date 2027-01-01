import { useState } from 'react';
import { apiMediaProps } from '../../../lib/api/origin';
import './cat-board.css';
import './asset-picture.css';

/** One picture on the stage, whole. Small pixel art is enlarged in crisp steps. */
export function AssetPicture({
  src,
  fallback,
  title,
  pixel,
}: {
  src: string;
  /** Shown when the picture itself is not handed out or cannot be drawn. */
  fallback?: string;
  title: string;
  pixel?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const [small, setSmall] = useState(false);
  return (
    <div className="stage ogm-asset-picture" data-pixel={(pixel && small) || undefined}>
      <img
        {...apiMediaProps(failed === src && fallback ? fallback : src)}
        onError={() => setFailed(src)}
        alt={title}
        onLoad={({ currentTarget }) =>
          setSmall(Math.max(currentTarget.naturalWidth, currentTarget.naturalHeight) <= 512)
        }
      />
    </div>
  );
}
