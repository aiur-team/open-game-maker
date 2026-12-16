const SCALED_IMAGE = /^[A-Z0-9][A-Z0-9._%+-]*@\d+x\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/iu;
// QA media references use names such as page@<hex hash>.webm. Match one label before the extension
// so a name containing a dotted email domain (owner@example.org.png) still gets checked.
const QA_MEDIA = /^[A-Z0-9._%+-]+@[A-Z0-9-]+\.(?:mp4|png|webm)$/iu;

export function isAssetFilename(filename: string): boolean {
  return SCALED_IMAGE.test(filename) || QA_MEDIA.test(filename);
}
