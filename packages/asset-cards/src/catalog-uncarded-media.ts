import { createHash } from 'node:crypto';
import { extname } from 'node:path';

import type { CatalogAsset } from './catalog.js';
import { catalogMediaUrl, type CatalogMedia } from './catalog-media.js';
import type { RecoveredMedia } from './catalog-recover.js';

const NO_PREVIEWS: Record<string, never> = Object.freeze({});
/** One flat string from 2+ parts: template literals and path.join keep a tree of concatenation nodes alive (#2133). */
export const flat = (...parts: string[]) => parts.join('');
const IMAGES = ['.png', '.webp', '.jpg', '.jpeg', '.gif'];
export const isImage = (local: string) => IMAGES.includes(extname(local).toLowerCase());
export const fileHash = (local: string) => createHash('sha256').update(local).digest('hex').slice(0, 24);

/** What one pack version's file-only assets share, so each file holds only its path inside `extracted`. */
export type UncardedPack = {
  readonly extracted: string;
  readonly rights: CatalogAsset['rights'];
  readonly inGame: boolean;
  /** Pictures drawn at intake for files that are not pictures (`catalogue_previews.py`), named by the asset id's hash. */
  readonly thumbnails: string;
  readonly drawn: ReadonlySet<string>;
};

/**
 * A file-only asset's recovered media, derived on read. ~416k files each held a recovered object, a preview object and
 * a full source path before (#2133).
 */
export class UncardedSource implements RecoveredMedia {
  readonly #pack: UncardedPack;
  readonly #local: string;
  constructor(pack: UncardedPack, local: string) {
    this.#pack = pack;
    this.#local = local;
  }
  get rights(): RecoveredMedia['rights'] {
    return this.#pack.rights;
  }
  get sourcePath(): string {
    return flat(this.#pack.extracted, this.#local);
  }
  get previews(): RecoveredMedia['previews'] {
    if (!this.#pack.inGame) return NO_PREVIEWS;
    if (isImage(this.#local)) return { thumb: this.sourcePath };
    const name = flat('file-', fileHash(this.#local), '.png');
    return this.#pack.drawn.has(name) ? { thumb: flat(this.#pack.thumbnails, name) } : NO_PREVIEWS;
  }
}

/** A file-only asset's `source` media reference, built on read rather than stored per file (#2133). */
class UncardedMedia {
  readonly #id: string;
  constructor(id: string) {
    this.#id = id;
  }
  get source(): string {
    return catalogMediaUrl(this.#id, 'source');
  }
  toJSON(): CatalogMedia {
    return { source: this.source };
  }
}

/** A file with a picture: `thumb` and `source` references (a separate class, so `'thumb' in` stays false for the rest). */
class UncardedPicturedMedia {
  readonly #id: string;
  constructor(id: string) {
    this.#id = id;
  }
  get thumb(): string {
    return catalogMediaUrl(this.#id, 'thumb');
  }
  get source(): string {
    return catalogMediaUrl(this.#id, 'source');
  }
  toJSON(): CatalogMedia {
    return { thumb: this.thumb, source: this.source };
  }
}

export const mediaOf = (id: string, { inGame }: UncardedPack, pictured: boolean): CatalogMedia =>
  !inGame ? NO_PREVIEWS : pictured ? new UncardedPicturedMedia(id) : new UncardedMedia(id);
