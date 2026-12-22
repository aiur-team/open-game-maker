const WEBP = 'image/webp';
const JPEG = 'image/jpeg';

/**
 * Safari answers a lossy WebP request with a large PNG. Published games keep only WebP, so their report pictures and
 * save thumbnails were dropped there (#3977). In such a browser the frame encodes JPEG and hands it over under the
 * WebP type, which reaches every build without a republish. Images are decoded by content, and the API stores report
 * pictures as real WebP. A request without a quality keeps the PNG and its transparency.
 */
export function installCanvasWebp(): void {
  if (typeof HTMLCanvasElement === 'undefined') return;
  const canvas = HTMLCanvasElement.prototype;
  const { toBlob, toDataURL } = canvas;
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  if (String(toDataURL.call(probe, WEBP, 0.5)).startsWith(`data:${WEBP}`)) return;
  canvas.toBlob = function (callback, type, quality) {
    if (type !== WEBP || typeof quality !== 'number') return toBlob.call(this, callback, type, quality);
    toBlob.call(this, (blob) => callback(blob && new Blob([blob], { type: WEBP })), JPEG, quality);
  };
  canvas.toDataURL = function (type, quality) {
    if (type !== WEBP || typeof quality !== 'number') return toDataURL.call(this, type, quality);
    return toDataURL.call(this, JPEG, quality).replace(`data:${JPEG}`, `data:${WEBP}`);
  };
}
