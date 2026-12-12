import type { AssetsLock } from './assets.js';
import { GAME_BUILD_MAX_ARCHIVE_ENTRIES } from './game.js';

export const UI_LIBRARY_LOCK_FILE = 'ui-library/.ogm-assets.lock.json';
export const UI_LIBRARY_PREVIEW_LOCK_FILE = '.ogm-preview-assets.lock.json';
export const UI_LIBRARY_MAX_FILES = GAME_BUILD_MAX_ARCHIVE_ENTRIES;
export const UI_LIBRARY_MAX_BYTES = 128 * 1024 * 1024;
export const UI_LIBRARY_MAX_FILE_BYTES = 64 * 1024 * 1024;
export type UiLibraryFile = { fileName: string; source: Uint8Array };

const TEXT_EXTENSIONS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.txt']);
const extension = (file: string) => file.slice(file.lastIndexOf('.')).toLowerCase();
const media = (file: UiLibraryFile) => !TEXT_EXTENSIONS.has(extension(file.fileName));

function distributable(asset: AssetsLock['assets'][number]): boolean {
  return (
    !!asset.credit &&
    asset.rights.uses.includes('in-game') &&
    asset.rights.audience === 'public' &&
    asset.rights.redistribution !== 'none'
  );
}

function decodeReferences(text: string): string {
  const codepoint = (value: string, radix: number) => {
    const code = Number.parseInt(value, radix);
    return Number.isInteger(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  };
  return text
    .replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/giu, (_match, hex: string | undefined, decimal: string | undefined) =>
      codepoint(hex ?? decimal!, hex ? 16 : 10),
    )
    .replace(/&colon;/giu, ':')
    .replace(/&(?:Tab|NewLine);/gu, '')
    .replace(/\\u\{([0-9a-f]{1,6})\}/giu, (_match, unicode: string) => codepoint(unicode, 16))
    .replace(
      /\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|([0-9a-f]{1,6})\s?)/giu,
      (_match, hex: string | undefined, unicode: string | undefined, css: string | undefined) =>
        codepoint(hex ?? unicode ?? css!, 16),
    )
    .replace(/[\t\n\r]/gu, '');
}

/** Unlisted media and embedded data URLs cannot inherit rights or credits from the asset lock. */
export function unverifiedUiLibraryFiles(
  files: UiLibraryFile[],
  lock: AssetsLock,
  hash: (source: Uint8Array) => string,
): string[] {
  const allowed = new Set(
    lock.assets
      .filter(distributable)
      .flatMap((asset) => [asset.sha256, ...(asset.files ?? []).map((file) => file.sha256)]),
  );
  return files
    .filter((file) => {
      if (extension(file.fileName) === '.br') return true;
      if (media(file)) return !allowed.has(hash(file.source));
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(file.source);
        const decoded = decodeReferences(text);
        return decoded.includes('\0') || /data:\s*(?:[a-z][a-z0-9.+-]*\/|;|,)/iu.test(decoded);
      } catch {
        return true;
      }
    })
    .map((file) => file.fileName);
}

/** Minimal lock evidence avoids exposing paths for unrelated game assets. */
export function uiLibraryLockEvidence(
  files: UiLibraryFile[],
  lock: AssetsLock,
  hash: (source: Uint8Array) => string,
): AssetsLock {
  const hashes = new Set(files.filter(media).map((file) => hash(file.source)));
  const assets = lock.assets.filter(
    (asset) =>
      distributable(asset) &&
      [asset.sha256, ...(asset.files ?? []).map((file) => file.sha256)].some((sha) => hashes.has(sha)),
  );
  return {
    version: 1,
    family: lock.family,
    pov: lock.pov,
    assets: assets.map((asset, index) => ({
      id: asset.id,
      sha256: asset.sha256,
      path: `gallery/${index}`,
      license: asset.license,
      rights: asset.rights,
      credit: asset.credit,
      added: asset.added,
      ...(asset.files
        ? {
            files: asset.files
              .filter((file) => hashes.has(file.sha256))
              .map((file, part) => ({ path: `gallery/${index}-${part}`, sha256: file.sha256 })),
          }
        : {}),
    })),
  };
}
