/** The families of apps/web/design-parity/fonts/fonts.css. */
const OFFLINE_FONTS = [
  'fredoka',
  'nunito',
  'lilita one',
  'luckiest guy',
  'alegreya',
  'almendra',
  'cinzel',
  'grenze gotisch',
  'im fell english',
  'medievalsharp',
  'patrick hand',
  'pirata one',
  'press start 2p',
  'spectral',
  'uncial antiqua',
  'unifrakturmaguntia',
  'vt323',
];

export function unsupportedGoogleFonts(url: URL): string[] {
  return url.searchParams
    .getAll('family')
    .map((family) => family.split(':')[0]!.replace(/\+/g, ' '))
    .filter((family) => !OFFLINE_FONTS.includes(family.toLowerCase()));
}
