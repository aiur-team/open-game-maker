import { useEffect } from 'react';

/** What a slice in a review card's frame tells the card: it loads, or there is something to see. */
type SliceState = 'loading' | 'shown';
const TYPE = 'ogm.review-slice';
/** Any other page in the frame, such as the sign-in, says nothing and is there to see. */
const SILENT_MS = 10_000;

/** The slice's side. */
export function useTellSliceShown(slice: boolean, shown: boolean): void {
  useEffect(() => {
    if (!slice || window.parent === window) return;
    const state: SliceState = shown ? 'shown' : 'loading';
    window.parent.postMessage({ type: TYPE, state }, window.location.origin);
  }, [slice, shown]);
}

/** The card's side. Returns the listener's end. */
export function onSliceShown(frame: HTMLIFrameElement, tell: () => void): () => void {
  const silent = setTimeout(tell, SILENT_MS);
  const listen = ({ data, origin, source }: MessageEvent<{ type?: string; state?: SliceState } | null>) => {
    if (origin !== window.location.origin || source !== frame.contentWindow || data?.type !== TYPE) return;
    clearTimeout(silent);
    if (data.state === 'shown') tell();
  };
  window.addEventListener('message', listen);
  return () => {
    clearTimeout(silent);
    window.removeEventListener('message', listen);
  };
}
