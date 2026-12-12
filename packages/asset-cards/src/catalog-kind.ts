import { extname } from 'node:path';

/** Kinds presented by the asset catalogue, independent of the card vocabulary. */
export const CATALOG_KINDS = [
  'sprite',
  'sheet',
  'texture',
  'model',
  'animation',
  'map',
  'tile',
  'effect',
  'music',
  'sfx',
  'voice',
  'ui-kit',
  'font',
  'tool',
] as const;

export type CatalogKind = (typeof CATALOG_KINDS)[number];

/** Classify a source-only file consistently before and after its card is written. */
export function sourceFileKind(file: string, pack: { id: string; title?: string }): CatalogKind | undefined {
  const ext = extname(file).toLowerCase();
  const hints = `${pack.id} ${pack.title ?? ''} ${file}`.toLowerCase();
  if (['.ttf', '.otf'].includes(ext)) return 'font';
  if (['.mp3', '.ogg', '.opus', '.wav', '.flac', '.m4a', '.aif', '.aiff'].includes(ext)) {
    if (/\b(voice|voices|voiceover|dialogue|vocal)\b/.test(hints)) return 'voice';
    return /\b(music|track|soundtrack|song|jingle)\b/.test(hints) ? 'music' : 'sfx';
  }
  if (['.glb', '.gltf', '.fbx', '.obj'].includes(ext)) return /\banimations?\b/.test(hints) ? 'animation' : 'model';
  if (!['.png', '.webp', '.jpg', '.jpeg', '.gif'].includes(ext)) return;
  if (/(^|\/)(?:maps?|battle[ -]?maps?)(?:\/|$)/i.test(file)) return 'map';
  if (/\b(ui|interface|icons?)\b/.test(hints)) return 'ui-kit';
  if (/\b(effect|effects|vfx|explosion)\b/.test(hints)) return 'effect';
  if (/\b(tile|tiles|tileset)\b/.test(hints)) return 'tile';
  if (/\b(sheet|spritesheet|atlas)\b/.test(hints)) return 'sheet';
  return 'sprite';
}

/** Translate a card kind/count key to the catalogue vocabulary. Unknown kinds stay unclassified. */
export function catalogKind(kind: string, subkind = ''): CatalogKind | undefined {
  const [top, ...rest] = kind.toLowerCase().split('/');
  const detail = (subkind || rest.join('/')).toLowerCase();
  switch (top) {
    case 'sprite':
      if (detail === 'tile' || detail.startsWith('tile/')) return 'tile';
      if (detail === 'sheet' || detail.startsWith('sheet/')) return 'sheet';
      return 'sprite';
    case 'model':
      return 'model';
    case 'anim':
    case 'animation':
      return 'animation';
    case 'inspiration':
      return detail === 'map' || detail.startsWith('map/') ? 'map' : undefined;
    case 'map':
      return 'map';
    case 'tile':
      return 'tile';
    case 'sheet':
      return 'sheet';
    case 'texture':
      return 'texture';
    case 'vfx':
    case 'effect':
      return 'effect';
    case 'ui':
      if (detail === 'font' || detail.startsWith('font/')) return 'font';
      return 'ui-kit';
    case 'ui-kit':
      return 'ui-kit';
    case 'font':
      return 'font';
    case 'audio':
      if (detail === 'music' || detail.startsWith('music/')) return 'music';
      if (detail === 'sfx' || detail.startsWith('sfx/')) return 'sfx';
      if (detail === 'ambience' || detail.startsWith('ambience/')) return 'sfx';
      if (detail === 'voice' || detail.startsWith('voice/')) return 'voice';
      return undefined;
    case 'music':
      return 'music';
    case 'sfx':
      return 'sfx';
    case 'voice':
      return 'voice';
    case 'tool':
      return 'tool';
    default:
      return undefined;
  }
}
