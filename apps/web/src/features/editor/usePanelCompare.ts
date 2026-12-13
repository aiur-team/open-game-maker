import { useLayoutEffect, useRef, useState } from 'react';

/** Wait for a saved look to replace an edited image in the game's five-second report ring. */
export const SAVED_LOOK_SETTLE_MS = 6_000;
const CAPTURE_RETRY_DELAYS = [250, SAVED_LOOK_SETTLE_MS];

export type Capture = (fresh?: boolean, signal?: AbortSignal) => Promise<string | undefined>;
export type SavedLook = { root: HTMLElement; capture: Capture; baseline: unknown; image: string };
type Source = { root: HTMLElement; capture: Capture; baseline: unknown };
type Look = Source & {
  unsaved: boolean;
  fresh: boolean;
  settledAt: number;
  retries: number;
  pending?: AbortController;
  image?: string;
};

export function usePanelCompare(
  panel: string | undefined,
  unsaved: boolean,
  root: HTMLElement | null | undefined,
  capture: Capture | undefined,
  baseline: unknown,
  savedLook?: SavedLook,
  freshOnBaselineChange = false,
) {
  const looks = useRef(new Map<string, Look>());
  const [images, setImages] = useState<ReadonlyMap<string, Look>>(() => new Map());
  const [retry, setRetry] = useState(0);
  const [split, setSplit] = useState(false);

  useLayoutEffect(
    () => () => {
      for (const look of looks.current.values()) look.pending?.abort();
      looks.current.clear();
    },
    [],
  );
  useLayoutEffect(() => {
    if (!panel || !root || !capture) return;
    const previous = looks.current.get(panel);
    const sameFrame = previous?.root === root && previous.capture === capture;
    const sameBaseline = sameFrame && previous.baseline === baseline;
    const needsCaptureAfterRevert = !unsaved && !previous?.image && !previous?.pending;
    const mustSettle = sameFrame && previous.unsaved && (!sameBaseline || needsCaptureAfterRevert);
    const saved =
      savedLook?.root === root && savedLook.capture === capture && savedLook.baseline === baseline
        ? savedLook.image
        : undefined;
    const look: Look =
      sameBaseline && !mustSettle
        ? previous
        : {
            root,
            capture,
            baseline,
            unsaved,
            fresh: freshOnBaselineChange && sameFrame && (!sameBaseline || previous.fresh),
            settledAt: mustSettle ? Date.now() + SAVED_LOOK_SETTLE_MS : 0,
            retries: 0,
          };
    look.unsaved = unsaved;
    if (unsaved && look.fresh) look.pending?.abort();
    const previousImage = look.image;
    if (saved) look.image = saved;
    if (look !== previous) {
      previous?.pending?.abort();
      looks.current.set(panel, look);
      setImages((current) => {
        if (!current.has(panel) && !look.image) return current;
        const next = new Map(current);
        if (look.image) next.set(panel, look);
        else next.delete(panel);
        return next;
      });
    } else if (saved && previousImage !== saved) {
      setImages((current) => new Map(current).set(panel, look));
    }
    if (unsaved || look.pending || look.image) return;

    const received = (image?: string) => {
      const aborted = look.pending?.signal.aborted;
      look.pending = undefined;
      if (looks.current.get(panel) !== look || look.image) return;
      if (!image || aborted) {
        // A cold editor can open before the game has sampled its first frame.
        const delay = CAPTURE_RETRY_DELAYS[look.retries];
        if (look.unsaved || delay === undefined) return;
        look.retries += 1;
        look.settledAt = Date.now() + delay;
        setRetry((count) => count + 1);
        return;
      }
      look.image = image;
      setImages((current) => new Map(current).set(panel, look));
    };
    const request = () => {
      look.pending = new AbortController();
      // Buffered requests freeze the report ring before edits arrive. A new scene must wait for its own draw.
      const still = look.fresh ? capture(true, look.pending.signal) : capture();
      void still.then(received, () => received());
    };
    const delay = look.settledAt - Date.now();
    if (delay <= 0) {
      request();
      return;
    }
    const timer = setTimeout(request, delay);
    return () => clearTimeout(timer);
  }, [baseline, capture, freshOnBaselineChange, panel, retry, root, savedLook, unsaved]);

  useLayoutEffect(() => {
    if (!panel || !unsaved) setSplit(false);
  }, [panel, unsaved]);

  const captured = panel ? images.get(panel) : undefined;
  const image =
    captured && captured.root === root && captured.capture === capture && captured.baseline === baseline
      ? captured.image
      : undefined;
  return { image, split, setSplit };
}
