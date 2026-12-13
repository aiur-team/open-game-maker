import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, posix, relative, sep } from 'node:path';
import {
  cspProblemsInCss,
  cspProblemsInHtml,
  GAME_BUILD_MAX_ARCHIVE_ENTRIES,
  UI_LIBRARY_MAX_BYTES,
  UI_LIBRARY_MAX_FILE_BYTES,
  UI_LIBRARY_MAX_FILES,
  type AssetsLock,
  type UiLibraryFile,
} from '@ogm/contracts';

const SAFE_NAME = /^(?!\.)[^/\\?#%\p{Cc}]+$/u;

type UiLibrary = { path: string; sourceDirectory: string; files: UiLibraryFile[] };

export function containsPath(parent: string, child: string): boolean {
  const location = relative(parent, child);
  return location !== '..' && !location.startsWith(`..${sep}`) && !isAbsolute(location);
}

function fitsUploadArchive(path: string): boolean {
  // The uploaders archive from `.` with ustar's 100-byte name and 155-byte prefix fields.
  const name = `./${path}`;
  if (Buffer.byteLength(name) <= 100) return true;
  for (let split = name.indexOf('/'); split !== -1 && split < name.length - 1; split = name.indexOf('/', split + 1)) {
    if (Buffer.byteLength(name.slice(0, split)) > 155) return false;
    if (Buffer.byteLength(name.slice(split + 1)) <= 100) return true;
  }
  return false;
}

/** An upload counts the tar root and directories alongside regular files. */
export function exceedsBuildArchiveEntryLimit(outputDir: string | undefined, paths: string[]): boolean {
  const entries = new Set(['.']);
  if (outputDir && existsSync(outputDir)) {
    for (const entry of readdirSync(outputDir, { recursive: true, withFileTypes: true })) {
      entries.add(relative(outputDir, join(entry.parentPath, entry.name)).split(sep).join('/'));
    }
  }
  for (const path of paths) {
    let entry = path;
    while (!entries.has(entry)) {
      entries.add(entry);
      entry = posix.dirname(entry);
    }
  }
  return entries.size > GAME_BUILD_MAX_ARCHIVE_ENTRIES;
}

/** Resolve the declared gallery before Vite copies its public directory. */
export function uiLibrarySource(gameRoot: string, foldedDesignDir: string): string | undefined {
  const designDir = join(gameRoot, 'design');
  const declaration = join(designDir, 'ui-library.json');
  let raw: string;
  try {
    raw = readFileSync(declaration, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('design/ui-library.json: invalid JSON');
  }
  const gallery = value && typeof value === 'object' && 'gallery' in value ? value.gallery : undefined;
  if (typeof gallery !== 'string') throw new Error('design/ui-library.json: gallery must be a path');
  const parts = gallery.split('/');
  const directory = dirname(join(gameRoot, ...parts));
  if (
    parts.length < 2 ||
    parts.some((part) => !SAFE_NAME.test(part) || part.trim() === '') ||
    !parts.at(-1)!.endsWith('.html') ||
    directory === designDir ||
    containsPath(directory, foldedDesignDir)
  ) {
    throw new Error('design/ui-library.json: gallery must be an HTML file in a dedicated game subdirectory');
  }

  // Refuse symlinks both along the path and within the gallery before reading files.
  let source = gameRoot;
  for (const part of parts) {
    source = join(source, part);
    let stat;
    try {
      stat = lstatSync(source);
    } catch {
      throw new Error(`design/ui-library.json: gallery is missing: ${gallery}`);
    }
    if (stat.isSymbolicLink()) throw new Error(`design/ui-library.json: gallery path contains a link: ${gallery}`);
  }
  if (!lstatSync(source).isFile()) throw new Error(`design/ui-library.json: gallery is not a file: ${gallery}`);
  const realDirectory = realpathSync(directory);
  if (
    containsPath(realDirectory, realpathSync(foldedDesignDir)) ||
    containsPath(realDirectory, realpathSync(designDir))
  )
    throw new Error('design/ui-library.json: gallery must be an HTML file in a dedicated game subdirectory');
  return source;
}

/** Build the gallery directory as a self-contained, build-relative asset tree. */
export function uiLibraryArtifacts(gameRoot: string, foldedDesignDir: string): UiLibrary | undefined {
  const source = uiLibrarySource(gameRoot, foldedDesignDir);
  if (!source) return undefined;

  const files: UiLibraryFile[] = [];
  let bytes = 0;
  function collect(dir: string, prefix: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      // Hidden files and folders are not gallery assets and can contain local configuration.
      if (
        entry.name.startsWith('.') ||
        entry.name.toLowerCase().endsWith('.map') ||
        entry.name.toLowerCase().endsWith('.md')
      )
        continue;
      if (!SAFE_NAME.test(entry.name) || entry.name.trim() === '')
        throw new Error(`design/ui-library.json: unsafe gallery filename: ${entry.name}`);
      const file = join(dir, entry.name);
      const name = `${prefix}/${entry.name}`;
      if (!fitsUploadArchive(entry.isDirectory() ? `${name}/` : name))
        throw new Error(`design/ui-library.json: gallery path cannot fit in the upload archive: ${name}`);
      if (entry.isDirectory()) collect(file, name);
      else if (entry.isFile()) {
        const size = lstatSync(file).size;
        bytes += size;
        if (size > UI_LIBRARY_MAX_FILE_BYTES || files.length >= UI_LIBRARY_MAX_FILES || bytes > UI_LIBRARY_MAX_BYTES)
          throw new Error('design/ui-library.json: gallery is too large');
        files.push({ fileName: name, source: readFileSync(file) });
      } else throw new Error(`design/ui-library.json: gallery contains a link or special file: ${name}`);
    }
  }
  collect(dirname(source), 'ui-library');
  return { path: `ui-library/${basename(source)}`, sourceDirectory: dirname(source), files };
}

/** Gallery loads must stay build-relative and pass the games host's content policy checks. */
export function uiLibraryCspFiles(files: UiLibraryFile[]): string[] {
  const blocked: string[] = [];
  const decoder = new TextDecoder();
  const options = { requireRelativeUrls: true, checkInlineStyles: true };
  for (const { fileName, source } of files) {
    const ext = extname(fileName).toLowerCase();
    if (ext !== '.css' && ext !== '.html' && ext !== '.htm') continue;
    const text = decoder.decode(source);
    const problems = ext === '.css' ? cspProblemsInCss(text, options) : cspProblemsInHtml(text, options);
    if (problems.length > 0) blocked.push(fileName);
  }
  return blocked;
}

/** Registration moves blob-backed media out of the checkout, so a directory scan alone can miss it. */
export function missingUiLibraryAssets(gameRoot: string, library: UiLibrary, lock: AssetsLock): string[] {
  const present = new Set(library.files.map(({ fileName }) => fileName));
  const missing = new Set<string>();
  for (const asset of lock.assets) {
    if (asset.source === 'library') continue; // These paths are relative to the asset pack.
    for (const { path } of [asset, ...(asset.files ?? [])]) {
      const source = join(gameRoot, path.replaceAll('\\', '/'));
      if (source === library.sourceDirectory || !containsPath(library.sourceDirectory, source)) continue;
      const name = relative(library.sourceDirectory, source).split(sep).join('/');
      if (!present.has(`ui-library/${name}`)) missing.add(name);
    }
  }
  return [...missing];
}
