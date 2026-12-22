import { pendingAssetPass } from './asset-pass';
import { renewAssetPass } from './origin';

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

/**
 * A page drawn before its pass is there, or with one that ran out overnight, asks for files that their server then
 * refuses. Those files aren't broken, so no component gets to hear of it: each is asked for again with the pass of now
 * (#3724).
 */
export function retryRefusedMedia(): void {
  /* One wait for each address. Offline, a new pass fails too, and asking for it on and on would never end. */
  const waited = new WeakMap<Element, string>();
  window.addEventListener(
    'error',
    (event) => {
      const media = event.target;
      if (!(media instanceof HTMLImageElement || media instanceof HTMLMediaElement)) return;
      const address = media.src;
      if (waited.get(media) === address) return;
      const pass = pendingAssetPass();
      if (!pass && !renew(media)) return;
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
