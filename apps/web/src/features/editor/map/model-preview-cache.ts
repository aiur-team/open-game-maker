import type { SceneModelPreview } from '../scenery-thumbnail-renderer';

/** Keep the current scene's previews until it closes, so a large scene does not continually evict itself. */
export function createModelPreviewCache(onChange: () => void, release: (preview: SceneModelPreview) => void) {
  const previews = new Map<string, SceneModelPreview>();
  const requested = new Map<string, AbortController>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let active = true;
  return {
    get(key: string, load?: (isActive: () => boolean, signal: AbortSignal) => Promise<SceneModelPreview>) {
      if (active && load && !requested.has(key)) {
        const controller = new AbortController();
        requested.set(key, controller);
        const current = () => active && requested.get(key) === controller && !controller.signal.aborted;
        void load(current, controller.signal)
          .then((preview) => {
            if (current()) previews.set(key, preview);
          })
          .catch(() => {
            if (!current()) return;
            // Keep failed requests blocked until the retry delay expires: redraws
            // while the asset is unavailable must not spin on the network.
            const timer = setTimeout(() => {
              retryTimers.delete(key);
              requested.delete(key);
              if (active) onChange();
            }, 5_000);
            retryTimers.set(key, timer);
          })
          .finally(() => {
            if (current()) onChange();
          });
      }
      return previews.get(key);
    },
    retain(keys: ReadonlySet<string>) {
      for (const [key, controller] of requested) {
        if (keys.has(key)) continue;
        requested.delete(key);
        controller.abort();
        const timer = retryTimers.get(key);
        if (timer !== undefined) clearTimeout(timer);
        retryTimers.delete(key);
        const preview = previews.get(key);
        previews.delete(key);
        if (preview && ![...previews.values()].some((other) => other.image === preview.image)) release(preview);
      }
    },
    dispose() {
      active = false;
      for (const controller of requested.values()) controller.abort();
      for (const preview of previews.values()) release(preview);
      for (const timer of retryTimers.values()) clearTimeout(timer);
      previews.clear();
      requested.clear();
      retryTimers.clear();
    },
  };
}
