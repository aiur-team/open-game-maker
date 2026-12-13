import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  AssetsLockSchema,
  creditsDocumentSchema,
  creditsFromLock,
  UI_LIBRARY_LOCK_FILE,
  UI_LIBRARY_MAX_BYTES,
  UI_LIBRARY_MAX_FILE_BYTES,
  UI_LIBRARY_MAX_FILES,
  uiLibraryPathSchema,
  unverifiedUiLibraryFiles,
  type UiLibraryFile,
} from '@ogm/contracts';

/** An optional declared gallery must be an actual file, not a missing path or a link. */
export async function hasDeclaredUiLibrary(directory: string, path: string | undefined): Promise<boolean> {
  if (path === undefined) return true;
  if (!uiLibraryPathSchema.safeParse(path).success) return false;
  try {
    const folder = await lstat(join(directory, 'ui-library'));
    const file = await lstat(join(directory, path));
    return folder.isDirectory() && file.isFile();
  } catch {
    return false;
  }
}

/** Verify uploaded gallery bytes against the locked rights and the build's generated credits. */
export async function verifyUiLibraryContents(
  directory: string,
  path: string | undefined,
  lockPath = join(directory, 'assets.lock.json'),
): Promise<boolean> {
  if (path === undefined) {
    // The SDK creates this marker only for a gallery that has a manifest entry.
    return lstat(join(directory, UI_LIBRARY_LOCK_FILE)).then(
      () => false,
      (error: NodeJS.ErrnoException) => error.code === 'ENOENT' || error.code === 'ENOTDIR',
    );
  }
  try {
    const files: UiLibraryFile[] = [];
    const root = join(directory, 'ui-library');
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    let bytes = 0;
    let count = 0;
    let evidence: unknown;
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) return false;
        continue;
      }
      if (!entry.isFile()) return false;
      const filePath = join(entry.parentPath, entry.name);
      const name = relative(directory, filePath).split(sep).join('/');
      const size = (await lstat(filePath)).size;
      bytes += size;
      count += 1;
      if (size > UI_LIBRARY_MAX_FILE_BYTES || count > UI_LIBRARY_MAX_FILES || bytes > UI_LIBRARY_MAX_BYTES)
        return false;
      if (name !== UI_LIBRARY_LOCK_FILE && (entry.name.startsWith('.') || /\.(?:md|map)$/iu.test(entry.name)))
        return false;
      const source = await readFile(filePath);
      if (name === UI_LIBRARY_LOCK_FILE) evidence = JSON.parse(source.toString('utf8'));
      else files.push({ fileName: name, source });
    }
    const proof = AssetsLockSchema.safeParse(evidence ?? { version: 1, family: 'any', pov: 'side', assets: [] });
    if (!proof.success) return false;
    if (proof.data.assets.length) {
      if (!(await lstat(lockPath)).isFile()) return false;
      const authoritative = AssetsLockSchema.safeParse(JSON.parse(await readFile(lockPath, 'utf8')));
      if (!authoritative.success) return false;
      const byId = new Map(authoritative.data.assets.map((asset) => [asset.id, asset]));
      for (const asset of proof.data.assets) {
        const original = byId.get(asset.id);
        if (
          !original ||
          asset.sha256 !== original.sha256 ||
          asset.license !== original.license ||
          asset.added !== original.added ||
          asset.rights.audience !== original.rights.audience ||
          asset.rights.redistribution !== original.rights.redistribution ||
          asset.rights.attribution !== original.rights.attribution ||
          [...asset.rights.uses].sort().join('\0') !== [...original.rights.uses].sort().join('\0') ||
          !asset.credit ||
          !original.credit ||
          asset.credit.pack !== original.credit.pack ||
          asset.credit.title !== original.credit.title ||
          asset.credit.licenseSource !== original.credit.licenseSource ||
          asset.credit.attribution !== original.credit.attribution ||
          asset.credit.source.label !== original.credit.source.label ||
          asset.credit.source.url !== original.credit.source.url ||
          (asset.files ?? []).some(
            (file) => !(original.files ?? []).some((candidate) => candidate.sha256 === file.sha256),
          )
        )
          return false;
      }
    }
    const hash = (source: Uint8Array) => createHash('sha256').update(source).digest('hex');
    if (unverifiedUiLibraryFiles(files, proof.data, hash).length) return false;
    const credits = creditsDocumentSchema.safeParse(
      JSON.parse(await readFile(join(directory, 'credits.json'), 'utf8')),
    );
    if (!credits.success) return false;
    return creditsFromLock(proof.data).packs.every((expected) =>
      credits.data.packs.some(
        (actual) =>
          actual.pack === expected.pack &&
          actual.title === expected.title &&
          actual.license === expected.license &&
          actual.licenseSource === expected.licenseSource &&
          actual.attribution === expected.attribution &&
          actual.private === expected.private &&
          actual.source.label === expected.source.label &&
          actual.source.url === expected.source.url,
      ),
    );
  } catch {
    return false;
  }
}
