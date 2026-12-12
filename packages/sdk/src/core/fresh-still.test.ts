import { afterEach, expect, it, vi } from 'vitest';

import { createFreshStillCapture } from './fresh-still.js';
import { linkHd2d } from './hd2d-link.js';
import * as encoding from '../saves/report-frame-encoding.js';
import * as thumbnail from '../saves/thumbnail.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('does not capture a frozen incident overlay as the new saved look', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const bitmap = { width: 320, height: 180, close: vi.fn() } as unknown as ImageBitmap;
  const snapshot = vi.spyOn(thumbnail, 'snapshotReportFrame').mockResolvedValue(bitmap);
  vi.spyOn(encoding, 'encodeReportFrame').mockResolvedValue({
    image: 'data:image/webp;base64,bmV3',
    fallback: false,
  });
  let drawn: (() => void) | undefined;
  const link = linkHd2d({
    state: () => ({ doc: {} }),
    apply() {},
    onRendered(callback) {
      drawn = callback;
      return () => {
        drawn = undefined;
      };
    },
  });
  const capture = createFreshStillCapture({ holdInput() {}, releaseInput() {} });
  const release = encoding.createReportViewHold(bitmap)();
  try {
    const blocked = capture.capture();
    drawn!();
    await expect(blocked).resolves.toBeUndefined();
    expect(snapshot).not.toHaveBeenCalled();

    release();
    const next = capture.capture();
    drawn!();
    await expect(next).resolves.toMatchObject({ image: 'data:image/webp;base64,bmV3', fallback: false });
    expect(snapshot).toHaveBeenCalledOnce();
    expect(bitmap.close).toHaveBeenCalledOnce();
  } finally {
    release();
    capture.dispose();
    link.unlink();
  }
});
