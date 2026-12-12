const SCALED_IMAGE = /^[A-Z0-9][A-Z0-9._%+-]*@\d+x\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/iu;

export function isScaledImageFilename(filename: string): boolean {
  return SCALED_IMAGE.test(filename);
}
