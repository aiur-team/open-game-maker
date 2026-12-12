import { REPORT_CAPTURE_MAX_CHARS } from '@ogm/contracts/bridge';

const workerCode = `onmessage = async ({ data: image }) => {
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('missing context');
    context.drawImage(image, 0, 0);
    image.close();
    for (const quality of [0.8, 0.6, 0.4, 0.2]) {
      const blob = await canvas.convertToBlob({type: 'image/webp', quality});
      if (blob.type === 'image/webp' && 4 * Math.ceil(blob.size / 3) + 23 <= ${REPORT_CAPTURE_MAX_CHARS}) {
        postMessage(blob); return;
      }
    }
    postMessage(null);
  } catch { image.close(); postMessage(null); }
}`;

function asDataUrl(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(undefined);
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
    try {
      reader.readAsDataURL(blob);
    } catch {
      resolve(undefined);
    }
  });
}

/** Share one incident-time overlay across concurrent fallback encodes. */
export function createReportViewHold(
  bitmap: ImageBitmap,
  onStart: () => void = () => {},
  onEnd: () => void = () => {},
): () => () => void {
  let overlay: HTMLCanvasElement | undefined;
  let holds = 0;
  return () => {
    if (!overlay) {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('capture overlay unavailable');
      context.drawImage(bitmap, 0, 0);
      Object.assign(canvas.style, {
        position: 'fixed',
        inset: '0',
        width: '100vw',
        height: '100vh',
        objectFit: 'contain',
        background: '#000',
        pointerEvents: 'auto',
        zIndex: '2147483647',
      });
      canvas.setAttribute('aria-label', 'Capturing screenshots');
      document.body.append(canvas);
      overlay = canvas;
      window.addEventListener('keydown', blockKey, true);
      window.addEventListener('keyup', blockKey, true);
      for (const type of blockedPointerEvents)
        window.addEventListener(type, blockPointer, { capture: true, passive: false });
      try {
        onStart();
      } catch (error) {
        canvas.remove();
        overlay = undefined;
        window.removeEventListener('keydown', blockKey, true);
        window.removeEventListener('keyup', blockKey, true);
        for (const type of blockedPointerEvents) window.removeEventListener(type, blockPointer, true);
        throw error;
      }
    }
    holds += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holds -= 1;
      if (holds === 0) {
        overlay?.remove();
        overlay = undefined;
        window.removeEventListener('keydown', blockKey, true);
        window.removeEventListener('keyup', blockKey, true);
        for (const type of blockedPointerEvents) window.removeEventListener(type, blockPointer, true);
        onEnd();
      }
    };
  };
}

function blockKey(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const blockedPointerEvents = [
  'pointerdown',
  'pointerup',
  'pointermove',
  'pointercancel',
  'mousedown',
  'mouseup',
  'mousemove',
  'wheel',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
] as const;
function blockPointer(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** The input must already contain all privacy masks. */
export async function encodeReportFrame(
  bitmap: ImageBitmap,
  holdView?: () => () => void,
  timeoutMs = 10_000,
): Promise<{ image: string; fallback: boolean } | undefined> {
  let worker: Worker | undefined;
  let url: string | undefined;
  try {
    if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
      url = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }));
      worker = new Worker(url);
      const copy = await createImageBitmap(bitmap);
      const blob = await new Promise<Blob | undefined>((resolve) => {
        const timer = setTimeout(() => resolve(undefined), timeoutMs);
        worker!.onmessage = ({ data }) => {
          clearTimeout(timer);
          resolve(data instanceof Blob ? data : undefined);
        };
        worker!.onerror = () => {
          clearTimeout(timer);
          resolve(undefined);
        };
        try {
          worker!.postMessage(copy, [copy]);
        } catch {
          clearTimeout(timer);
          copy.close();
          resolve(undefined);
        }
      });
      if (blob) {
        const image = await asDataUrl(blob);
        if (image) return { image, fallback: false };
      }
    }
  } catch {
    // Unsupported workers or OffscreenCanvas fall back only after play pauses.
  } finally {
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
  }
  let release: (() => void) | undefined;
  try {
    release = holdView?.();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(bitmap, 0, 0);
    for (const quality of [0.8, 0.6, 0.4, 0.2]) {
      const blob = await new Promise<Blob | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        canvas.toBlob(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          'image/webp',
          quality,
        );
      });
      if (!blob) return undefined;
      if (blob.type !== 'image/webp' || 4 * Math.ceil(blob.size / 3) + 23 > REPORT_CAPTURE_MAX_CHARS) continue;
      const image = await asDataUrl(blob);
      if (image) return { image, fallback: true };
    }
  } catch {
    /* An unreadable bitmap is omitted from the report. */
  } finally {
    release?.();
  }
  return undefined;
}
