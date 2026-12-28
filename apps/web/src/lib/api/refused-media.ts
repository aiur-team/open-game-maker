import { pendingAssetPass } from './asset-pass';
import { assetOrigin, renewAssetPass } from './origin';

/** Puts the pass of now into a picture's or clip's addresses. When one changes, the browser loads the file again. */
function renew(media: Element): boolean {
  let changed = false;
  for (const element of [media, ...(media.closest('picture')?.querySelectorAll('source') ?? [])])
    for (const name of ['src', 'srcset', 'poster']) {
      const address = element.getAttribute(name) ?? '';
      const next = renewAssetPass(address);
      if (next === address) continue;
      element.setAttribute(name, next);
      changed = true;
    }
  return changed;
}

/** Waits before each new try at one of our files that failed with nothing to renew. */
const AGAIN_MS = [2_000, 8_000, 30_000];

function ourServers(): string[] {
  const games = import.meta.env?.VITE_GAMES_ORIGIN as string | undefined;
  return [assetOrigin, games ? new URL(games).origin : ''].filter(Boolean);
}

/**
 * Our files can also fail for a while for reasons a pass doesn't fix: a browser that holds the files' server back until
 * its user allows it (a computer on the same private network), a dropped connection, a busy server. Without a new try,
 * such a picture stayed empty until the page was loaded again. Each address is tried again a few times; the component
 * still hears of every failure.
 */
function tryAgainLater(
  media: HTMLImageElement | HTMLMediaElement,
  tries: WeakMap<Element, { src: string; count: number }>,
) {
  const src = media.getAttribute('src') ?? '';
  const address = (media as HTMLImageElement).currentSrc || media.src;
  if (!src || !ourServers().some((origin) => address.startsWith(`${origin}/`))) return;
  const tried = tries.get(media);
  const count = tried?.src === src ? tried.count : 0;
  if (count >= AGAIN_MS.length) return;
  tries.set(media, { src, count: count + 1 });
  setTimeout(() => {
    if (!media.isConnected || media.getAttribute('src') !== src) return;
    if (media instanceof HTMLMediaElement) media.load();
    else media.setAttribute('src', src);
  }, AGAIN_MS[count]);
}

/**
 * A page drawn before its pass is there, or with one that ran out overnight, asks for files that their server then
 * refuses. Those files aren't broken, so no component gets to hear of it: each is asked for again with the pass of now
 * (#3724).
 */
export function retryRefusedMedia(): void {
  /* One wait for each address. Offline, a new pass fails too, and asking for it on and on would never end. */
  const waited = new WeakMap<Element, string>();
  const tries = new WeakMap<Element, { src: string; count: number }>();
  window.addEventListener(
    'error',
    (event) => {
      const media = event.target;
      if (!(media instanceof HTMLImageElement || media instanceof HTMLMediaElement)) return;
      const address = media.src;
      if (waited.get(media) === address) return;
      const pass = pendingAssetPass();
      if (!pass && !renew(media)) {
        tryAgainLater(media, tries);
        return;
      }
      event.stopImmediatePropagation();
      if (!pass) return;
      waited.set(media, address);
      void pass.then(() => {
        if (!renew(media) && media.src === address) media.dispatchEvent(new Event('error'));
      });
    },
    true,
  );
}
