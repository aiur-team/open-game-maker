import jsQR from 'jsqr';

export function scanQr({ data, width, height }) {
  const pixels = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  return jsQR(pixels, width, height, { inversionAttempts: 'dontInvert' })?.data;
}
