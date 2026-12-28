import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sceneryToDesign } from '../scenery/design.js';
import { paintedSceneryControls } from '../scenery/painted-controls.js';
import { manifestSource } from './manifest-source.js';
import { assertNoGameMenu, type BundleFile } from './shell-menu.js';
import { withStableChunkNames } from './stable-chunks.js';
import {
  containsPath,
  exceedsBuildArchiveEntryLimit,
  missingUiLibraryAssets,
  uiLibraryArtifacts,
  uiLibraryCspFiles,
  uiLibrarySource,
} from './ui-library.js';
import {
  AssetsLockSchema,
  codeCreditsSchema,
  creditsFromLock,
  gameManifestSchema,
  parseScenery,
  renderCredits,
  StrictDesignDocSchema,
  UI_LIBRARY_LOCK_FILE,
  UI_LIBRARY_MAX_BYTES,
  UI_LIBRARY_MAX_FILE_BYTES,
  UI_LIBRARY_MAX_FILES,
  UI_LIBRARY_PREVIEW_LOCK_FILE,
  uiLibraryLockEvidence,
  unverifiedUiLibraryFiles,
  type CreditsDocument,
  type DesignDoc,
  type GameManifest,
} from '@ogm/contracts';

/* Node-only (a Vite plugin for game builds): tsc emits it; the browser bundle in scripts/build.mjs leaves it out. */

/** Where the games host and the API read a build's manifest and design (services/api/src/design/base-doc.ts). */
export const MANIFEST_FILE = 'manifest.json';
export const DESIGN_FILE = 'design/design.json';
export const CREDITS_FILE = 'credits.json';
export const SCENERY_FILE = 'scenery.json';

/** Read and validate optional shared scenery data against the game's lock. */
export function sceneryArtifact(gameRoot: string, lockFile: string): string | undefined {
  let raw: string;
  try {
    raw = readFileSync(join(gameRoot, SCENERY_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const lock = AssetsLockSchema.parse(JSON.parse(readFileSync(lockFile, 'utf8')));
  return `${JSON.stringify(parseScenery(JSON.parse(raw), lock.assets), null, 2)}\n`;
}

/**
 * Files a game keeps in `design/` that are not design docs. The creator feedback ledger (#567) and the decision record
 * (#595) are game data — the creator's rejections and the questions already put to them — so the build must not fold
 * them into the published design doc. The visual scope is verification evidence, not a design doc. The UI library
 * pointer (core #1476) is read by `gm context`, not by the game. The build folds every other `*.json` there.
 */
export const DESIGN_DIR_NON_DOCS = ['feedback.json', 'decisions.json', 'look-scope.json', 'ui-library.json'];

export function regenerateCredits(
  lockFile: string,
  creditsFile: string,
  gameRoot = dirname(lockFile),
): CreditsDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(lockFile, 'utf8'));
  } catch (error) {
    throw new Error(`assets lock is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  const lock = AssetsLockSchema.parse(raw);
  const codeFile = join(gameRoot, 'code-credits.json');
  let codeRaw: string | undefined;
  try {
    codeRaw = readFileSync(codeFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const code = codeRaw === undefined ? [] : codeCreditsSchema.parse(JSON.parse(codeRaw));
  const document = creditsFromLock(lock, code);
  const generated = renderCredits(lock, code);
  let existing: string | undefined;
  try {
    existing = readFileSync(creditsFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (existing !== undefined && existing !== generated) {
    throw new Error(
      `${creditsFile} differs from generated credits. Move manual credits to code-credits.json, then remove CREDITS.md and rebuild to regenerate it.`,
    );
  }
  if (existing === undefined) writeFileSync(creditsFile, generated);
  return document;
}

function mergeDisjoint<T>(into: Record<string, T>, from: Record<string, T>, what: string, file: string): void {
  for (const [key, value] of Object.entries(from)) {
    if (key in into) throw new Error(`design/${file}: ${what} "${key}" is already defined by another design file`);
    into[key] = value;
  }
}

/** Fold every design-doc `*.json` in a design directory (name order) into one doc; a key defined twice is an error. */
export function foldDesignFiles(designDir: string): DesignDoc {
  const files = readdirSync(designDir)
    .filter((name) => name.endsWith('.json') && !DESIGN_DIR_NON_DOCS.includes(name))
    .sort();
  if (files.length === 0) throw new Error(`${designDir} has no design files`);

  let folded: DesignDoc | undefined;
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(designDir, file), 'utf8'));
    } catch (error) {
      throw new Error(`design/${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    const parsed = StrictDesignDocSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`design/${file} is not a valid design doc: ${parsed.error.message}`);
    const doc = parsed.data;
    if (!folded) {
      folded = { schemaVersion: doc.schemaVersion, globals: {}, entities: {} };
    } else if (doc.schemaVersion !== folded.schemaVersion) {
      throw new Error(`design/${file}: schemaVersion ${doc.schemaVersion} differs from ${folded.schemaVersion}`);
    }
    mergeDisjoint(folded.globals, doc.globals, 'global', file);
    mergeDisjoint(folded.entities, doc.entities, 'entity', file);
  }
  return folded as DesignDoc;
}

/**
 * A packed core release names its core commit in its version: `0.0.0-core.<sha12>`, or `<x>-<pre>.core.<sha12>` when the
 * package version is already a prerelease (packages/core-release/src/version.ts).
 */
export const CORE_VERSION = /[-.]core\.(?:g(?=0\d{11}$))?([0-9a-f]{12})$/;

/** This package's own version: the core release a game installed, or the workspace's `0.0.0`. */
export function ownSdkVersion(): string {
  const file = fileURLToPath(new URL('../../package.json', import.meta.url));
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

/**
 * The `sdk` a build records. A game that declares no SDK (or `*`) gets the core release it was built with, so a live
 * build names its core; an explicit value is the game's own. A workspace build, which is no core release, keeps `*`.
 */
export function resolvedSdk(declared: unknown, installed: string): string {
  const open = declared === undefined || declared === '*';
  if (!open) return declared as string;
  return CORE_VERSION.test(installed) ? installed : '*';
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Stable entity IDs keep editor transactions attached to the same scenery after a rebuild. */
export function sceneryEntityId(itemId: string): string {
  let value = BigInt(`0x${createHash('sha256').update(itemId).digest('hex').slice(0, 32)}`);
  let encoded = '';
  for (let i = 0; i < 26; i++) {
    encoded = CROCKFORD[Number(value & 31n)]! + encoded;
    value >>= 5n;
  }
  return `e_${encoded}`;
}

type EmitContext = {
  emitFile(file: { type: 'asset'; fileName: string; source: string | Uint8Array }): string;
  warn?(message: string): void;
};
type OutputDirectory = { dir?: string };
type BuildStartContext = {
  environment: {
    config: {
      root: string;
      build: {
        write: boolean;
        outDir: string;
        rollupOptions: { output?: OutputDirectory | OutputDirectory[] };
      };
    };
  };
};

function uiLibraryGameRoot(designDir: string): string {
  const start = resolve(designDir);
  let current = start;
  while (basename(current) !== 'design' && dirname(current) !== current) current = dirname(current);
  return basename(current) === 'design' ? dirname(current) : dirname(start);
}

function assertGalleryOutsidePublic(sourceDirectory: string, publicDir: string | false | undefined): void {
  if (!publicDir || !existsSync(publicDir)) return;
  const publicRoot = realpathSync(publicDir);
  const galleryRoot = realpathSync(sourceDirectory);
  if (containsPath(publicRoot, galleryRoot) || containsPath(galleryRoot, publicRoot))
    throw new Error('design/ui-library.json: gallery must be outside the Vite public directory');
  if (existsSync(join(publicDir, 'ui-library')))
    throw new Error('design/ui-library.json: public/ui-library conflicts with the gallery output');
  const pending = [publicRoot];
  while (pending.length) {
    const directory = pending.pop()!;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink())
        throw new Error('design/ui-library.json: Vite public directory cannot contain symbolic links with a gallery');
      if (entry.isDirectory()) pending.push(join(directory, entry.name));
    }
  }
}

/** Vite plugin: publish the host artifacts and refresh the game's checked-in credits from its current lock. */
export function gmBuildArtifacts(options: {
  manifest: GameManifest;
  designDir: string;
  /** Game root for a nonstandard design directory. */
  gameRoot?: string;
  assetsLockFile?: string;
  creditsFile?: string;
  /** The installed `@gm/sdk` version; defaults to this package's own. */
  sdkVersion?: string;
}) {
  const foldedDesignDir = resolve(options.designDir);
  const gameRoot = options.gameRoot ? resolve(options.gameRoot) : dirname(foldedDesignDir);
  const galleryRoot = options.gameRoot ? gameRoot : uiLibraryGameRoot(foldedDesignDir);
  let publicDir: string | false | undefined;
  let isBuild = false;
  const preparedOutputs = new WeakSet<BuildStartContext['environment']>();
  return withStableChunkNames({
    name: 'gm-build-artifacts',
    /* After Vite emits the page, so the menu check also reads index.html. */
    enforce: 'post' as const,
    configResolved(config: { publicDir: string | false; command?: string; build?: { copyPublicDir?: boolean } }) {
      publicDir = config.build?.copyPublicDir === false ? false : config.publicDir;
      isBuild = config.command === 'build';
      if (isBuild && publicDir) {
        const source = uiLibrarySource(galleryRoot, foldedDesignDir);
        if (source) assertGalleryOutsidePublic(dirname(source), publicDir);
      }
    },
    buildStart(this: BuildStartContext) {
      if (!isBuild || preparedOutputs.has(this.environment)) return;
      const { root, build } = this.environment.config;
      if (!build.write) return;
      const { output } = build.rollupOptions;
      const outputs = Array.isArray(output) ? output : [output];
      const publicRoot = publicDir && existsSync(publicDir) ? realpathSync(publicDir) : undefined;
      // Vite merges public files into every configured output directory at the first renderStart.
      for (const option of outputs) {
        const outDir = resolve(root, option?.dir || build.outDir);
        const previous = join(outDir, 'ui-library');
        if (
          !lstatSync(previous, { throwIfNoEntry: false })?.isDirectory() ||
          !lstatSync(join(outDir, UI_LIBRARY_LOCK_FILE), { throwIfNoEntry: false })?.isFile()
        )
          continue;
        const previousDirectory = realpathSync(previous);
        const source = uiLibrarySource(galleryRoot, foldedDesignDir);
        if (source && containsPath(previousDirectory, realpathSync(dirname(source))))
          throw new Error('design/ui-library.json: gallery source is inside the gallery output directory');
        if (publicRoot && (containsPath(publicRoot, previousDirectory) || containsPath(previousDirectory, publicRoot)))
          continue;
        rmSync(previous, { force: true, recursive: true });
      }
      preparedOutputs.add(this.environment);
    },
    watchChange(this: BuildStartContext) {
      preparedOutputs.delete(this.environment);
    },
    generateBundle(
      this: EmitContext,
      output?: OutputDirectory,
      bundle: Record<string, BundleFile> = {},
      isWrite = false,
    ) {
      assertNoGameMenu(options.manifest, bundle);
      const lockFile = options.assetsLockFile ?? join(gameRoot, 'assets.lock.json');
      let library = uiLibraryArtifacts(galleryRoot, foldedDesignDir);
      let libraryLock: string | undefined;
      if (library) assertGalleryOutsidePublic(library.sourceDirectory, publicDir);
      if (library && Object.keys(bundle).some((name) => name === 'ui-library' || name.startsWith('ui-library/'))) {
        throw new Error('design/ui-library.json: generated files conflict with the gallery output');
      }
      if (library) {
        const lock = AssetsLockSchema.parse(JSON.parse(readFileSync(lockFile, 'utf8')));
        const hash = (source: Uint8Array) => createHash('sha256').update(source).digest('hex');
        const missing = missingUiLibraryAssets(galleryRoot, library, lock);
        const unverified = missing.length ? [] : unverifiedUiLibraryFiles(library.files, lock, hash);
        const blocked = missing.length || unverified.length ? [] : uiLibraryCspFiles(library.files);
        let message: string | undefined;
        if (missing.length)
          message = `restore locked media beside the gallery before building: ${missing.slice(0, 5).join(', ')}`;
        else if (unverified.length)
          message = `register redistributable assets and remove embedded media or authored .br files: ${unverified.slice(0, 5).join(', ')}`;
        else if (blocked.length)
          message = `use build-relative dependencies and follow the games host CSP: ${blocked.slice(0, 5).join(', ')}`;
        if (message) {
          message = `design/ui-library.json: gallery omitted; ${message}`;
          if (this.warn) this.warn(message);
          else console.warn(message);
          library = undefined;
        } else {
          const evidence = uiLibraryLockEvidence(library.files, lock, hash);
          if (evidence.assets.length) {
            let rootEvidence: typeof evidence | undefined;
            try {
              const rootLock = AssetsLockSchema.parse(
                JSON.parse(readFileSync(join(galleryRoot, 'assets.lock.json'), 'utf8')),
              );
              rootEvidence = uiLibraryLockEvidence(library.files, rootLock, hash);
            } catch {
              // Publication stages the game-root lock, so an external lock alone cannot authorize media.
            }
            if (JSON.stringify(rootEvidence) !== JSON.stringify(evidence)) {
              const message =
                'design/ui-library.json: gallery omitted; its media must match the game-root assets.lock.json';
              if (this.warn) this.warn(message);
              else console.warn(message);
              library = undefined;
            }
          }
          if (library) libraryLock = JSON.stringify(evidence);
          const size =
            (library?.files.reduce((total, file) => total + file.source.byteLength, 0) ?? 0) +
            Buffer.byteLength(libraryLock ?? '');
          if (
            library &&
            (Buffer.byteLength(libraryLock!) > UI_LIBRARY_MAX_FILE_BYTES ||
              library.files.length + 1 > UI_LIBRARY_MAX_FILES ||
              size > UI_LIBRARY_MAX_BYTES)
          ) {
            const message =
              'design/ui-library.json: gallery omitted; the gallery and its lock evidence exceed the build limits';
            if (this.warn) this.warn(message);
            else console.warn(message);
            library = undefined;
            libraryLock = undefined;
          }
        }
      }
      const manifest = gameManifestSchema.parse({
        ...options.manifest,
        uiLibrary: library?.path,
        sdk: resolvedSdk(options.manifest.sdk, options.sdkVersion ?? ownSdkVersion()),
      });
      let design = foldDesignFiles(options.designDir);
      const scenery = sceneryArtifact(gameRoot, lockFile);
      if (
        manifest.capabilities.includes('scenery') &&
        (scenery !== undefined || !('scenery.settings' in design.globals))
      ) {
        const lock = AssetsLockSchema.parse(JSON.parse(readFileSync(lockFile, 'utf8')));
        const raw = scenery
          ? JSON.parse(scenery)
          : {
              version: 1,
              items: [],
              terrain: [],
              lighting: 'warm-forest',
              camera: { position: [8, 8, 8], target: [0, 0, 0], zoom: 1 },
            };
        const scene = parseScenery(raw, lock.assets);
        design = sceneryToDesign(scene, design, sceneryEntityId);
        const controls: unknown[] = Array.isArray(manifest.controls) ? manifest.controls : [];
        if (scene.backdrop) {
          const has = (id: string) =>
            controls.some(
              (control) => typeof control === 'object' && control !== null && 'id' in control && control.id === id,
            );
          manifest.controls = [
            ...controls,
            ...(!has('scenery.backdrop')
              ? [
                  {
                    id: 'scenery.backdrop',
                    label: 'Backdrop',
                    scope: 'global',
                    path: '/globals/scenery.backdrop',
                    widget: { kind: 'custom', renderer: 'game-overlay', id: 'scenery-backdrop' },
                    default: scene.backdrop,
                  },
                ]
              : []),
            ...paintedSceneryControls.filter((candidate) => !has(candidate.id)),
          ];
        }
      }
      const credits = regenerateCredits(lockFile, options.creditsFile ?? join(gameRoot, 'CREDITS.md'), gameRoot);
      if (library) {
        const paths = [
          ...Object.keys(bundle),
          'index.html',
          MANIFEST_FILE,
          DESIGN_FILE,
          CREDITS_FILE,
          ...(scenery === undefined ? [] : [SCENERY_FILE]),
          ...(existsSync(join(galleryRoot, 'achievements.json')) ? ['achievements.json'] : []),
          // Publish and preview stage the source lock under different names. Leave room for one entry.
          ...(existsSync(join(galleryRoot, 'assets.lock.json')) ? [UI_LIBRARY_PREVIEW_LOCK_FILE] : []),
          UI_LIBRARY_LOCK_FILE,
          ...library.files.map(({ fileName }) => fileName),
        ];
        if (exceedsBuildArchiveEntryLimit(isWrite ? output?.dir : undefined, paths)) {
          const message =
            'design/ui-library.json: gallery omitted; the build would exceed the upload archive entry limit';
          if (this.warn) this.warn(message);
          else console.warn(message);
          delete manifest.uiLibrary;
          library = undefined;
          libraryLock = undefined;
        }
      }
      for (const file of library?.files ?? []) this.emitFile({ type: 'asset', ...file });
      if (libraryLock) this.emitFile({ type: 'asset', fileName: UI_LIBRARY_LOCK_FILE, source: libraryLock });
      this.emitFile({ type: 'asset', fileName: MANIFEST_FILE, source: manifestSource(manifest, this) });
      this.emitFile({ type: 'asset', fileName: DESIGN_FILE, source: `${JSON.stringify(design, null, 2)}\n` });
      if (scenery !== undefined) this.emitFile({ type: 'asset', fileName: SCENERY_FILE, source: scenery });
      this.emitFile({ type: 'asset', fileName: CREDITS_FILE, source: `${JSON.stringify(credits, null, 2)}\n` });
    },
  });
}
