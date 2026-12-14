// These functions run inside the deployed browser; keep them closure-free for Playwright serialization.
export function reviewRoundMediaReady(): boolean {
  const deck = document.querySelector('.build-review-dialog');
  const image = deck?.querySelector('img') as HTMLImageElement | null;
  const video = deck?.querySelector('video') as HTMLVideoElement | null;
  const audio = deck?.querySelector('audio') as HTMLAudioElement | null;
  return Boolean(image && image.naturalWidth > 0 && video && video.readyState >= 2 && audio && audio.duration > 1);
}

export function reviewOptionImageReady(): boolean {
  const image = document.querySelector('.worker-review-option img') as HTMLImageElement | null;
  return Boolean(image && image.naturalWidth > 0);
}

// Runs inside the signed-in page: HTTP success alone does not prove media can decode.
export async function decodeQaMedia({
  mediaUrl,
  mediaKind,
}: {
  mediaUrl: string;
  mediaKind: 'still' | 'clip' | 'audio';
}): Promise<boolean> {
  const element = document.createElement(mediaKind === 'still' ? 'img' : mediaKind === 'clip' ? 'video' : 'audio');
  element.style.display = 'none';
  document.body.append(element);
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 10_000);
      const finish = (ok: boolean) => {
        window.clearTimeout(timer);
        resolve(ok);
      };
      element.addEventListener('error', () => finish(false), { once: true });
      if (element instanceof HTMLImageElement) {
        element.addEventListener('load', () => finish(element.naturalWidth > 0), { once: true });
      } else {
        element.preload = 'auto';
        element.addEventListener(
          mediaKind === 'clip' ? 'loadeddata' : 'loadedmetadata',
          () =>
            finish(
              mediaKind === 'clip'
                ? element.readyState >= 2
                : Number.isFinite(element.duration) && element.duration > 1,
            ),
          { once: true },
        );
      }
      element.src = mediaUrl;
    });
  } finally {
    element.remove();
  }
}
