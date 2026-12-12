// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startQrCamera } from './camera';

const jsQR = vi.hoisted(() => vi.fn());
vi.mock('jsqr', () => ({ default: jsQR }));

const frame = 'OGS1/0123456789AB/01/01:ABCD';

function fakeCamera() {
  const track = Object.assign(new EventTarget(), {
    kind: 'video',
    readyState: 'live',
    stop: vi.fn(),
  });
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const getUserMedia = vi.fn<() => Promise<MediaStream>>().mockResolvedValue(stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });

  const video = document.createElement('video');
  Object.defineProperties(video, {
    readyState: { value: HTMLMediaElement.HAVE_CURRENT_DATA },
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 },
  });
  vi.spyOn(video, 'play').mockResolvedValue();
  return { video, stream, track, getUserMedia };
}

function fakeNativeDetector() {
  const detect = vi.fn<() => Promise<{ rawValue: string }[]>>().mockResolvedValue([]);
  vi.stubGlobal(
    'BarcodeDetector',
    class {
      static async getSupportedFormats() {
        return ['qr_code'];
      }

      detect = detect;
    },
  );
  return detect;
}

describe('save QR camera', () => {
  let stop: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    jsQR.mockReset();
  });

  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads a numbered frame with the rear camera and stops once the transfer completes', async () => {
    const { video, track, getUserMedia } = fakeCamera();
    const detect = fakeNativeDetector().mockResolvedValue([{ rawValue: frame }]);
    const onFrame = vi.fn().mockReturnValue(true);
    const onFailure = vi.fn();

    stop = startQrCamera(video, onFrame, onFailure);
    await vi.advanceTimersByTimeAsync(500);

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
    });
    expect(detect).toHaveBeenCalledExactlyOnceWith(video);
    expect(onFrame).toHaveBeenCalledExactlyOnceWith(frame, expect.any(AbortSignal));
    expect(onFailure).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
  });

  it('releases camera permission that arrives after the page has left', async () => {
    const { video, stream, track, getUserMedia } = fakeCamera();
    const detect = fakeNativeDetector();
    const onFrame = vi.fn();
    const onFailure = vi.fn();
    let grant!: (stream: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise((resolve) => (grant = resolve)));

    stop = startQrCamera(video, onFrame, onFailure);
    stop();
    grant(stream);
    await vi.advanceTimersByTimeAsync(500);

    expect(track.stop).toHaveBeenCalledOnce();
    expect(video.play).not.toHaveBeenCalled();
    expect(detect).not.toHaveBeenCalled();
    expect(onFrame).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('reports denied permission so the page can offer a retry', async () => {
    const { video, getUserMedia } = fakeCamera();
    getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    const onFrame = vi.fn();
    const onFailure = vi.fn();

    stop = startQrCamera(video, onFrame, onFailure);
    await vi.advanceTimersByTimeAsync(500);

    expect(onFailure).toHaveBeenCalledExactlyOnceWith('denied');
    expect(onFrame).not.toHaveBeenCalled();
  });

  it('expires an incomplete scan and ignores a delayed decoder result', async () => {
    const { video, track } = fakeCamera();
    const detect = fakeNativeDetector();
    const onFrame = vi.fn();
    const onFailure = vi.fn();
    let finish!: (result: { rawValue: string }[]) => void;
    detect.mockReturnValue(new Promise((resolve) => (finish = resolve)));

    stop = startQrCamera(video, onFrame, onFailure);
    await vi.advanceTimersByTimeAsync(30_000);
    finish([{ rawValue: frame }]);
    await vi.advanceTimersByTimeAsync(100);

    expect(detect).toHaveBeenCalledOnce();
    expect(onFrame).not.toHaveBeenCalled();
    expect(onFailure).toHaveBeenCalledExactlyOnceWith('expired');
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('interrupts the scan if the browser leaves the page', async () => {
    const { video, track } = fakeCamera();
    fakeNativeDetector();
    const onFailure = vi.fn();

    stop = startQrCamera(video, vi.fn(), onFailure);
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('pagehide'));

    expect(onFailure).toHaveBeenCalledExactlyOnceWith('interrupted');
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('reads bounded canvas frames locally when native decoding is unavailable', async () => {
    const { video, track } = fakeCamera();
    vi.stubGlobal('BarcodeDetector', undefined);
    const drawImage = vi.fn();
    const data = new Uint8ClampedArray();
    const getImageData = vi.fn().mockReturnValue({ data });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
      getImageData,
    } as unknown as CanvasRenderingContext2D);
    jsQR.mockReturnValue({ data: frame });
    const onFrame = vi.fn().mockReturnValue(true);
    const onFailure = vi.fn();

    stop = startQrCamera(video, onFrame, onFailure);
    await vi.waitFor(() => expect(onFrame).toHaveBeenCalledExactlyOnceWith(frame, expect.any(AbortSignal)));

    expect(drawImage).toHaveBeenCalledExactlyOnceWith(video, 0, 0, 960, 540);
    expect(jsQR).toHaveBeenCalledExactlyOnceWith(data, 960, 540, { inversionAttempts: 'dontInvert' });
    expect(track.stop).toHaveBeenCalledOnce();
    expect(onFailure).not.toHaveBeenCalled();
  });
});
