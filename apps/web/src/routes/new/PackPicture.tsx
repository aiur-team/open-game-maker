import { useState } from 'react';

import { Icon } from '../../components/Icon';
import { apiMediaProps } from '../../lib/api/origin';
import './pack-picture.css';

/** A pack's picture. While it loads the frame says so, and a pack without one shows its name (#3653). */
export function PackPicture({
  sources,
  name,
  alt = '',
  loading = false,
}: {
  /** Addresses in order of preference; the next one is tried when one fails. */
  sources: readonly (string | null | undefined)[];
  name: string;
  alt?: string;
  /** Something else, such as a video, may still fill the frame. */
  loading?: boolean;
}) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [loaded, setLoaded] = useState<string>();
  const source = sources.find((candidate): candidate is string => Boolean(candidate) && !failed.includes(candidate!));
  const pending = loading || source !== undefined;
  return (
    <>
      {source !== undefined && loaded === source ? null : (
        <span className="new-pack-status">
          <Icon name="other" />
          {pending ? null : <span className="new-pack-name">{name}</span>}
          <span>{pending ? 'Loading…' : 'No picture'}</span>
        </span>
      )}
      {source !== undefined ? (
        <img
          {...apiMediaProps(source)}
          alt={alt}
          onLoad={() => setLoaded(source)}
          onError={() => setFailed((earlier) => [...earlier, source])}
        />
      ) : null}
    </>
  );
}
