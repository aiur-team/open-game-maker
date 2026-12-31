import { useEffect, useRef, useState } from 'react';

import { usePlayShown } from './play-shown';
import { onSliceShown } from './slice-frame';

/** The reviewed build in its scenario, in the game's own page. The tap on the card starts it. */
export function ReviewSlice({ url, title }: { url: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [shown, setShown] = useState(false);
  usePlayShown(shown);
  useEffect(() => onSliceShown(frame.current!, () => setShown(true)), [url]);
  return (
    <div className="review-deck-playable">
      <iframe
        ref={frame}
        allow="autoplay; fullscreen; gamepad"
        className="review-slice"
        src={`${url}${url.includes('?') ? '&' : '?'}start=1`}
        title={title}
      />
    </div>
  );
}
