type QrReader = (video: HTMLVideoElement) => Promise<string | null>;

interface NativeQrDetector {
  detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

interface NativeQrDetectorConstructor {
  new (options: { formats: ['qr_code'] }): NativeQrDetector;
  getSupportedFormats(): Promise<string[]>;
}

const FRAME_INTERVAL_MS = 75;
const SCAN_TIMEOUT_MS = 30_000;
const MAX_FRAME_SIZE = 960;

export type CameraFailure = 'denied' | 'unavailable' | 'interrupted' | 'expired';
export type CameraFrame = (value: string, signal: AbortSignal) => boolean | void | Promise<boolean | void>;

async function canvasReader(): Promise<QrReader> {
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Camera image processing is unavailable');

  return async (video) => {
    const scale = Math.min(1, MAX_FRAME_SIZE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    return jsQR(pixels.data, width, height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}

async function createQrReader(): Promise<QrReader> {
  const { BarcodeDetector } = globalThis as typeof globalThis & {
    BarcodeDetector?: NativeQrDetectorConstructor;
  };

  if (BarcodeDetector) {
    try {
      const formats = await BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        let fallback: QrReader | undefined;
        return async (video) => {
          if (!fallback) {
            try {
              const codes = await detector.detect(video);
              return codes[0]?.rawValue ?? null;
            } catch {
              fallback = await canvasReader();
            }
          }
          return fallback(video);
        };
      }
    } catch {
      // Native barcode support varies by browser and platform.
    }
  }
  return canvasReader();
}

export function startQrCamera(
  video: HTMLVideoElement,
  onFrame: CameraFrame,
  onFailure: (reason: CameraFailure) => void,
): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  let tracks: MediaStreamTrack[] = [];
  let nextFrame: number | undefined;
  const expiry = window.setTimeout(() => fail('expired'), SCAN_TIMEOUT_MS);

  function stop() {
    if (signal.aborted) return;
    abort.abort();
    window.clearTimeout(expiry);
    window.clearTimeout(nextFrame);
    window.removeEventListener('pagehide', interrupt);
    document.removeEventListener('visibilitychange', handleVisibility);
    for (const track of tracks) {
      track.removeEventListener('ended', interrupt);
      track.stop();
    }
    tracks = [];
    video.srcObject = null;
  }

  function fail(reason: CameraFailure) {
    if (signal.aborted) return;
    stop();
    onFailure(reason);
  }

  function interrupt() {
    fail('interrupted');
  }

  function handleVisibility() {
    if (document.visibilityState === 'hidden') interrupt();
  }

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      fail('unavailable');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 800 }, height: { ideal: 600 } },
      });
    } catch (error) {
      const denied = error instanceof DOMException && error.name === 'NotAllowedError';
      fail(denied ? 'denied' : 'unavailable');
      return;
    }

    if (signal.aborted) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    tracks = stream.getTracks();
    if (!tracks.some((track) => track.kind === 'video' && track.readyState === 'live')) {
      interrupt();
      return;
    }
    for (const track of tracks) track.addEventListener('ended', interrupt);
    video.srcObject = stream;

    try {
      await video.play();
      if (signal.aborted) return;
      const readFrame = await createQrReader();
      if (signal.aborted) return;

      const scan = async () => {
        try {
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) {
            const value = await readFrame(video);
            if (signal.aborted) return;
            if (value && (await onFrame(value, signal))) stop();
          }
          if (!signal.aborted) nextFrame = window.setTimeout(() => void scan(), FRAME_INTERVAL_MS);
        } catch {
          interrupt();
        }
      };
      void scan();
    } catch {
      interrupt();
    }
  }

  window.addEventListener('pagehide', interrupt);
  document.addEventListener('visibilitychange', handleVisibility);
  handleVisibility();
  if (!signal.aborted) void start();
  return stop;
}
