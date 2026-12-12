// @vitest-environment node
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { build as viteBuild } from 'vite';
import { UI_LIBRARY_LOCK_FILE, UI_LIBRARY_MAX_FILES, type GameManifest } from '@ogm/contracts';
import { gmBuildArtifacts } from './index.js';

const roots: string[] = [];

function game() {
  const root = mkdtempSync(join(tmpdir(), 'gm-ui-library-'));
  roots.push(root);
  const design = join(root, 'design');
  mkdirSync(design);
  writeFileSync(join(design, 'level.json'), JSON.stringify({ schemaVersion: 1, globals: {}, entities: {} }));
  writeFileSync(
    join(root, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'pixel-art', pov: 'side', assets: [] }),
  );
  const manifest = JSON.parse(
    readFileSync(join(process.cwd(), '../contracts/fixtures/game.v1.json'), 'utf8'),
  ) as GameManifest;
  return { root, design, manifest };
}

function registerAsset(
  root: string,
  path: string,
  data: Uint8Array,
  rights = { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
) {
  const lock = JSON.parse(readFileSync(join(root, 'assets.lock.json'), 'utf8'));
  lock.assets.push({
    id: 't3:ui/chip',
    path,
    source: 'blob',
    sha256: createHash('sha256').update(data).digest('hex'),
    license: 'CC0',
    rights,
    credit: {
      pack: 'fixture',
      title: 'Fixture',
      licenseSource: 'LICENSE',
      attribution: 'Creator',
      source: { label: 'Fixture' },
    },
    added: '2026-11-01',
  });
  writeFileSync(join(root, 'assets.lock.json'), JSON.stringify(lock));
}

function build(input: ReturnType<typeof game>) {
  const files = new Map<string, string | Uint8Array>();
  gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
    emitFile(file) {
      files.set(file.fileName, file.source);
      return file.fileName;
    },
  });
  return files;
}

function pointer(design: string, gallery: unknown) {
  writeFileSync(join(design, 'ui-library.json'), JSON.stringify({ gallery }));
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('published game UI library', () => {
  it('emits the gallery and its adjacent assets byte-for-byte, with the entry in the manifest', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui/assets'), { recursive: true });
    pointer(input.design, 'design/ui/States.dc.html');
    writeFileSync(join(input.design, 'ui/States.dc.html'), '<link href="cellar.css"><img src="assets/chip.png">');
    writeFileSync(join(input.design, 'ui/cellar.css'), '.chip { color: red }');
    writeFileSync(join(input.design, 'ui/cellar.css.map'), 'source map');
    writeFileSync(join(input.design, 'ui/upper.MAP'), 'source map');
    writeFileSync(join(input.design, 'ui/README.md'), 'design notes');
    const chip = Buffer.from([0, 255, 35, 128]);
    writeFileSync(join(input.design, 'ui/assets/chip.png'), chip);
    registerAsset(input.root, 'design/ui/assets/chip.png', chip);
    const files = build(input);
    expect(JSON.parse(String(files.get('manifest.json'))).uiLibrary).toBe('ui-library/States.dc.html');
    expect(String(files.get('ui-library/States.dc.html'))).toContain('cellar.css');
    expect(String(files.get('ui-library/cellar.css'))).toContain('.chip');
    expect(Buffer.from(files.get('ui-library/assets/chip.png')!)).toEqual(Buffer.from([0, 255, 35, 128]));
    expect(files.has('ui-library/ui-library.json')).toBe(false);
    expect(files.has('ui-library/cellar.css.map')).toBe(false);
    expect(files.has('ui-library/upper.MAP')).toBe(false);
    expect(files.has('ui-library/README.md')).toBe(false);
    const unchanged = build(game());
    expect(JSON.parse(String(unchanged.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect([...unchanged.keys()].some((name) => name.startsWith('ui-library/'))).toBe(false);
  });

  it('omits a gallery with unregistered media while allowing the game build to succeed', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<img src="unlisted.png">');
    writeFileSync(join(input.design, 'ui/unlisted.png'), Buffer.from([1, 2, 3]));
    const files = new Map<string, string | Uint8Array>();
    const warnings: string[] = [];
    gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn(message: string) {
        warnings.push(message);
      },
    });
    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect([...files.keys()].some((name) => name.startsWith('ui-library/'))).toBe(false);
    expect(warnings.join(' ')).toContain('unlisted.png');
  });

  it('omits a gallery when registration moved a locked dependency out of the checkout', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<img src="chip.png">');
    const chip = Buffer.from([1, 2, 3]);
    registerAsset(input.root, 'design/ui/chip.png', chip);
    const files = new Map<string, string | Uint8Array>();
    const warnings: string[] = [];
    gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn: (message) => warnings.push(message),
    });

    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect(files.has('ui-library/index.html')).toBe(false);
    expect(warnings.join(' ')).toContain('restore locked media beside the gallery before building: chip.png');
    writeFileSync(join(input.design, 'ui/chip.png'), chip);
    expect(build(input).get('ui-library/chip.png')).toEqual(chip);
  });

  it('keeps the gallery when a library asset has an unrelated pack-relative path', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    registerAsset(input.root, 'design/ui/chip.png', Buffer.from([1, 2, 3]));
    const lockPath = join(input.root, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    Object.assign(lock.assets[0], { id: 't1:fixture/chip@1', source: 'library' });
    writeFileSync(lockPath, JSON.stringify(lock));

    expect(build(input).get('ui-library/index.html')).toBeDefined();
  });

  it.each([
    ['linked stylesheet', 'index.html', '<link rel="stylesheet" href="https://fonts.example/gallery.css">'],
    ['font source', 'gallery.css', '@font-face { src: url(https://fonts.example/gallery.woff2) }'],
    ['style block', 'index.html', '<style>@import "https://fonts.example/gallery.css";</style>'],
    ['style attribute', 'index.html', '<div style="background: url(https://images.example/chip.png)"></div>'],
    ['root-relative stylesheet', 'index.html', '<link rel="stylesheet" href="/ui-library/gallery.css">'],
    ['root-relative font source', 'gallery.css', '@font-face { src: url(/ui-library/gallery.woff2) }'],
    ['root-relative style block', 'index.html', '<style>@import "/ui-library/gallery.css";</style>'],
    ['root-relative style attribute', 'index.html', '<div style="background: url(/ui-library/chip.png)"></div>'],
  ])('omits a gallery whose %s would be blocked by the games host', (_dependency, file, contents) => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<link rel="stylesheet" href="gallery.css">');
    writeFileSync(join(input.design, 'ui', file), contents);
    const files = new Map<string, string | Uint8Array>();
    const warnings: string[] = [];
    gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
      emitFile(asset) {
        files.set(asset.fileName, asset.source);
        return asset.fileName;
      },
      warn: (message) => warnings.push(message),
    });

    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect(files.has('ui-library/index.html')).toBe(false);
    expect(warnings.join(' ')).toContain(`games host CSP: ui-library/${file}`);
  });

  it.each([
    'data:image/png;base64,AQID',
    'data:application/font-woff2;base64,AQID',
    'data:;charset=UTF-8;base64,AQID',
    'data&#58;image/png;base64,AQID',
    'd&#97;ta&#x3a;image/png;base64,AQID',
    'data&#9;:image/png;base64,AQID',
    'data&Tab;:image/png;base64,AQID',
    String.raw`data\u{3a}image/png;base64,AQID`,
  ])('omits a gallery with embedded media: %s', (embedded) => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), `<img src="${embedded}">`);
    const files = new Map<string, string | Uint8Array>();
    const warnings: string[] = [];
    gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn(message: string) {
        warnings.push(message);
      },
    });
    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect(warnings.join(' ')).toContain('index.html');
  });

  it('omits a gallery when the matching asset does not allow redistribution', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    const image = Buffer.from([4, 5, 6]);
    writeFileSync(join(input.design, 'ui/image.png'), image);
    registerAsset(input.root, 'design/ui/image.png', image, {
      uses: ['in-game'],
      audience: 'private',
      redistribution: 'none',
      attribution: null,
    });
    const files = new Map<string, string | Uint8Array>();
    const warnings: string[] = [];
    gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn(message: string) {
        warnings.push(message);
      },
    });
    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect(warnings.join(' ')).toContain('image.png');
  });

  it('accepts safe game-relative gallery paths with spaces and Unicode', () => {
    const input = game();
    mkdirSync(join(input.root, 'docs/ui'), { recursive: true });
    pointer(input.design, 'docs/ui/Component Gallery.html');
    writeFileSync(join(input.root, 'docs/ui/Component Gallery.html'), '<img src="é.png">');
    const picture = Buffer.from([1, 2, 255]);
    writeFileSync(join(input.root, 'docs/ui/é.png'), picture);
    registerAsset(input.root, 'docs/ui/é.png', picture);
    const files = build(input);
    expect(JSON.parse(String(files.get('manifest.json'))).uiLibrary).toBe('ui-library/Component Gallery.html');
    expect(Buffer.from(files.get('ui-library/é.png')!)).toEqual(Buffer.from([1, 2, 255]));
  });

  it('finds the library when the folded design documents live in a nested directory', async () => {
    const input = game();
    const nested = join(input.design, 'game');
    mkdirSync(nested);
    writeFileSync(join(nested, 'level.json'), JSON.stringify({ schemaVersion: 1, globals: {}, entities: {} }));
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'nested game gallery');
    const files = new Map<string, string | Uint8Array>();
    gmBuildArtifacts({
      manifest: input.manifest,
      designDir: nested,
      assetsLockFile: join(input.root, 'assets.lock.json'),
      creditsFile: join(input.root, 'CREDITS.md'),
    }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
    });
    expect(JSON.parse(String(files.get('manifest.json'))).uiLibrary).toBe('ui-library/index.html');
    expect(String(files.get('ui-library/index.html'))).toBe('nested game gallery');
    const frontend = join(input.root, 'frontend');
    mkdirSync(frontend);
    writeFileSync(join(frontend, 'index.html'), '<!doctype html><title>fixture</title>');
    await viteBuild({
      root: frontend,
      configFile: false,
      logLevel: 'silent',
      plugins: [
        gmBuildArtifacts({
          manifest: input.manifest,
          designDir: nested,
          assetsLockFile: join(input.root, 'assets.lock.json'),
          creditsFile: join(input.root, 'CREDITS.md'),
        }),
      ],
    });
    expect(JSON.parse(readFileSync(join(frontend, 'dist/manifest.json'), 'utf8')).uiLibrary).toBe(
      'ui-library/index.html',
    );
    expect(readFileSync(join(frontend, 'dist/ui-library/index.html'), 'utf8')).toBe('nested game gallery');
  });

  it('omits external-lock media until the game-root lock matches', () => {
    const input = game();
    const external = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    const image = Buffer.from([7, 8, 9]);
    writeFileSync(join(input.design, 'ui/image.png'), image);
    registerAsset(external.root, 'design/ui/image.png', image);
    const files = new Map<string, string | Uint8Array>();
    const warnings: string[] = [];
    const plugin = gmBuildArtifacts({
      manifest: input.manifest,
      designDir: input.design,
      assetsLockFile: join(external.root, 'assets.lock.json'),
      creditsFile: join(input.root, 'CREDITS.md'),
    });
    plugin.generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn(message: string) {
        warnings.push(message);
      },
    });
    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect(warnings.join(' ')).toContain('assets.lock.json');
    writeFileSync(join(input.root, 'assets.lock.json'), readFileSync(join(external.root, 'assets.lock.json')));
    files.clear();
    plugin.generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn(message: string) {
        warnings.push(message);
      },
    });
    expect(JSON.parse(String(files.get('manifest.json'))).uiLibrary).toBe('ui-library/index.html');
  });

  it('finds the gallery when the asset lock is stored outside the game root', () => {
    const input = game();
    const shared = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    const files = new Map<string, string | Uint8Array>();
    gmBuildArtifacts({
      manifest: input.manifest,
      designDir: input.design,
      assetsLockFile: join(shared.root, 'assets.lock.json'),
      creditsFile: join(input.root, 'CREDITS.md'),
    }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
    });
    expect(JSON.parse(String(files.get('manifest.json'))).uiLibrary).toBe('ui-library/index.html');
  });

  it('rejects an existing Vite public directory at the gallery output path', async () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    mkdirSync(join(input.root, 'public/ui-library'), { recursive: true });
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    writeFileSync(join(input.root, 'public/ui-library/index.html'), 'existing');
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    await expect(
      viteBuild({
        root: input.root,
        configFile: false,
        logLevel: 'silent',
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      }),
    ).rejects.toThrow(/ui.library/i);
  });

  it('rejects a gallery inside the Vite public directory even when its media is unverified', async () => {
    const input = game();
    mkdirSync(join(input.root, 'public/gallery'), { recursive: true });
    pointer(input.design, 'public/gallery/index.html');
    writeFileSync(join(input.root, 'public/gallery/index.html'), '<img src="unlisted.png">');
    writeFileSync(join(input.root, 'public/gallery/unlisted.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    await expect(
      viteBuild({
        root: input.root,
        configFile: false,
        logLevel: 'silent',
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      }),
    ).rejects.toThrow(/public/i);
    expect(existsSync(join(input.root, 'dist/gallery/unlisted.png'))).toBe(false);
  });

  it('rejects reserved public output even when the declared gallery would be omitted', async () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    mkdirSync(join(input.root, 'public/ui-library'), { recursive: true });
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<img src="unlisted.png">');
    writeFileSync(join(input.design, 'ui/unlisted.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(input.root, 'public/ui-library/unlisted.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    await expect(
      viteBuild({
        root: input.root,
        configFile: false,
        logLevel: 'silent',
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      }),
    ).rejects.toThrow(/public/i);
    expect(existsSync(join(input.root, 'dist/ui-library/unlisted.png'))).toBe(false);
  });

  it('rejects a Vite public directory nested in the gallery', async () => {
    const input = game();
    mkdirSync(join(input.design, 'ui/assets'), { recursive: true });
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<img src="assets/unlisted.png">');
    writeFileSync(join(input.design, 'ui/assets/unlisted.png'), Buffer.from([1, 2, 3]));
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    await expect(
      viteBuild({
        root: input.root,
        publicDir: join(input.design, 'ui/assets'),
        configFile: false,
        logLevel: 'silent',
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      }),
    ).rejects.toThrow(/public/i);
  });

  it.each(['directory', 'file'])('rejects a Vite public %s link to gallery media', async (kind) => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    mkdirSync(join(input.root, 'public'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<img src="unlisted.png">');
    writeFileSync(join(input.design, 'ui/unlisted.png'), Buffer.from([1, 2, 3]));
    const source = kind === 'directory' ? join(input.design, 'ui') : join(input.design, 'ui/unlisted.png');
    symlinkSync(source, join(input.root, 'public/gallery-link'));
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    await expect(
      viteBuild({
        root: input.root,
        configFile: false,
        logLevel: 'silent',
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      }),
    ).rejects.toThrow(/public.*link/i);
    expect(existsSync(join(input.root, 'dist/gallery-link'))).toBe(false);
  });

  it('does not reject the public path when Vite public copying is disabled', async () => {
    const input = game();
    mkdirSync(join(input.root, 'public/gallery'), { recursive: true });
    pointer(input.design, 'public/gallery/index.html');
    writeFileSync(join(input.root, 'public/gallery/index.html'), 'gallery');
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    await viteBuild({
      root: input.root,
      configFile: false,
      logLevel: 'silent',
      build: { copyPublicDir: false },
      plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
    });
    expect(JSON.parse(readFileSync(join(input.root, 'dist/manifest.json'), 'utf8')).uiLibrary).toBe(
      'ui-library/index.html',
    );
    expect(existsSync(join(input.root, 'dist/gallery/index.html'))).toBe(false);
  });

  it('removes a stale generated gallery when Vite preserves the output directory', async () => {
    const input = game();
    const gallery = join(input.design, 'ui');
    mkdirSync(gallery);
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(gallery, 'index.html'), 'gallery');
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    const rebuild = () =>
      viteBuild({
        root: input.root,
        configFile: false,
        logLevel: 'silent',
        build: { emptyOutDir: false },
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      });

    await rebuild();
    expect(existsSync(join(input.root, 'dist/ui-library/index.html'))).toBe(true);
    writeFileSync(join(input.root, 'dist/retained.txt'), 'other build output');
    writeFileSync(join(gallery, 'unverified.png'), Buffer.from([1, 2, 3]));

    await rebuild();
    expect(JSON.parse(readFileSync(join(input.root, 'dist/manifest.json'), 'utf8')).uiLibrary).toBeUndefined();
    expect(existsSync(join(input.root, 'dist/ui-library'))).toBe(false);
    expect(existsSync(join(input.root, 'dist/retained.txt'))).toBe(true);
  });

  it('replaces stale generated gallery output with authored public files in each output directory', async () => {
    const input = game();
    const gallery = join(input.design, 'ui');
    mkdirSync(gallery);
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(gallery, 'index.html'), 'gallery');
    writeFileSync(join(input.root, 'index.html'), '<!doctype html><title>fixture</title>');
    const output = ['dist', 'other-dist'].map((dir) => ({ dir: join(input.root, dir) }));
    const rebuild = () =>
      viteBuild({
        root: input.root,
        configFile: false,
        logLevel: 'silent',
        build: { emptyOutDir: false, rolldownOptions: { output } },
        plugins: [gmBuildArtifacts({ manifest: input.manifest, designDir: input.design })],
      });

    await rebuild();
    for (const { dir } of output) expect(existsSync(join(dir, UI_LIBRARY_LOCK_FILE))).toBe(true);
    rmSync(join(input.design, 'ui-library.json'));
    const authored = join(input.root, 'public/ui-library');
    mkdirSync(authored, { recursive: true });
    writeFileSync(join(authored, 'authored.txt'), 'authored asset');

    await rebuild();
    for (const { dir } of output) {
      expect(readFileSync(join(dir, 'ui-library/authored.txt'), 'utf8')).toBe('authored asset');
      expect(existsSync(join(dir, UI_LIBRARY_LOCK_FILE))).toBe(false);
      expect(existsSync(join(dir, 'ui-library/index.html'))).toBe(false);
      expect(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))).not.toHaveProperty('uiLibrary');
    }
  });

  it('rejects generated game assets anywhere in the reserved gallery directory', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    const plugin = gmBuildArtifacts({ manifest: input.manifest, designDir: input.design });
    expect(() =>
      plugin.generateBundle.call({ emitFile: () => '' }, undefined, {
        'ui-library/game.js': { fileName: 'ui-library/game.js', type: 'asset', source: 'game code' },
      }),
    ).toThrow(/ui.library/i);
  });

  it('rejects a generated collision even when the gallery would be omitted', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), '<img src="unlisted.png">');
    writeFileSync(join(input.design, 'ui/unlisted.png'), Buffer.from([1, 2, 3]));
    const plugin = gmBuildArtifacts({ manifest: input.manifest, designDir: input.design });
    expect(() =>
      plugin.generateBundle.call({ emitFile: () => '' }, undefined, {
        'ui-library/game.js': { fileName: 'ui-library/game.js', type: 'asset', source: 'game code' },
      }),
    ).toThrow(/ui.library/i);
  });

  it('omits the gallery if it would exceed the upload archive entry limit', () => {
    const input = game();
    const outDir = join(input.root, 'dist');
    mkdirSync(join(outDir, 'copied-public-dir'), { recursive: true });
    const designDir = join(input.design, 'game');
    mkdirSync(designDir);
    writeFileSync(join(designDir, 'level.json'), readFileSync(join(input.design, 'level.json')));
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    // Leave room for the tar root, directories, metadata and gallery at the boundary.
    const bundle = Object.fromEntries(
      Array.from({ length: UI_LIBRARY_MAX_FILES - 12 }, (_, index) => {
        const fileName = `assets/asset-${index}.txt`;
        return [fileName, { fileName, type: 'asset' as const, source: '' }];
      }),
    );
    const plugin = gmBuildArtifacts({
      manifest: input.manifest,
      designDir,
      assetsLockFile: join(input.root, 'assets.lock.json'),
    });
    const build = () => {
      const files = new Map<string, string | Uint8Array>();
      const warn = vi.fn();
      plugin.generateBundle.call(
        {
          emitFile(file) {
            files.set(file.fileName, file.source);
            return file.fileName;
          },
          warn,
        },
        { dir: outDir },
        bundle,
        true,
      );
      return { files, warn };
    };

    expect(build().files.has('ui-library/index.html')).toBe(true);
    writeFileSync(join(outDir, 'copied-public-dir/file.txt'), 'one more archive entry');
    const { files, warn } = build();
    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
    expect(files.has('ui-library/index.html')).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('upload archive entry limit'));
  });

  it.each([
    'design/ui/missing.html',
    '../escape.html',
    '/tmp/escape.html',
    'design/level.json',
    'design/ui/../else.html',
  ])('rejects an unsafe or missing gallery: %s', (path) => {
    const input = game();
    pointer(input.design, path);
    expect(() => build(input)).toThrow(/ui.library/i);
  });

  it('rejects malformed declarations instead of silently publishing an incomplete gallery', () => {
    const input = game();
    writeFileSync(join(input.design, 'ui-library.json'), '{');
    expect(() => build(input)).toThrow(/ui.library/i);
  });

  it.each(['design', 'design/game'])('keeps %s private by requiring a dedicated gallery folder', (path) => {
    const input = game();
    const designDir = join(input.root, path);
    mkdirSync(designDir, { recursive: true });
    pointer(input.design, `${path}/index.html`);
    writeFileSync(join(designDir, 'index.html'), 'gallery');
    writeFileSync(join(designDir, 'feedback.json'), '{"private":"creator feedback"}');
    const plugin = gmBuildArtifacts({
      manifest: input.manifest,
      designDir,
      assetsLockFile: join(input.root, 'assets.lock.json'),
    });
    expect(() => plugin.generateBundle.call({ emitFile: () => '' })).toThrow(/dedicated game subdirectory/i);
  });

  it('keeps folded design documents out of an enclosing gallery directory', () => {
    const input = game();
    const documents = join(input.design, 'ui', 'documents');
    mkdirSync(documents, { recursive: true });
    writeFileSync(join(documents, 'level.json'), readFileSync(join(input.design, 'level.json')));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui', 'index.html'), 'gallery');
    const plugin = gmBuildArtifacts({
      manifest: input.manifest,
      designDir: documents,
      assetsLockFile: join(input.root, 'assets.lock.json'),
    });

    expect(() => plugin.generateBundle.call({ emitFile: () => '' })).toThrow('dedicated game subdirectory');
  });

  it('does not package the directory that the design configuration resolves to', () => {
    const input = game();
    const gallery = join(input.design, 'ui');
    const documents = join(gallery, 'documents');
    const alias = join(input.design, 'documents');
    mkdirSync(documents, { recursive: true });
    symlinkSync(documents, alias, 'dir');
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(gallery, 'index.html'), 'gallery');
    const plugin = gmBuildArtifacts({ manifest: input.manifest, designDir: alias, gameRoot: input.root });

    expect(() => plugin.generateBundle.call({ emitFile: () => '' })).toThrow('dedicated game subdirectory');
  });

  it('uses the explicit game root for the default assets lock and credits in a nested layout', () => {
    const input = game();
    const documents = join(input.design, 'documents');
    mkdirSync(documents);
    writeFileSync(join(documents, 'level.json'), readFileSync(join(input.design, 'level.json')));
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    const plugin = gmBuildArtifacts({ manifest: input.manifest, designDir: documents, gameRoot: input.root });
    const files = new Map<string, string | Uint8Array>();
    plugin.generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
    });

    expect(JSON.parse(String(files.get('manifest.json')))).toHaveProperty('uiLibrary', 'ui-library/index.html');
    expect(readFileSync(join(input.root, 'CREDITS.md'), 'utf8')).toContain('# Credits');
  });

  it('checks the upload archive filename limit in UTF-8 bytes', () => {
    const input = game();
    const gallery = join(input.design, 'ui');
    mkdirSync(gallery);
    const accepted = `${'é'.repeat(47)}x.html`;
    pointer(input.design, `design/ui/${accepted}`);
    writeFileSync(join(gallery, accepted), 'gallery');
    expect(build(input).has(`ui-library/${accepted}`)).toBe(true);

    const tooLong = `${'é'.repeat(48)}.html`;
    writeFileSync(join(gallery, tooLong), 'another gallery file');

    expect(() => build(input)).toThrow('gallery path cannot fit in the upload archive');
  });

  it('reserves compressed gallery sidecars for the artifact host even when the bytes are registered', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    const sidecar = Buffer.from('registered bytes');
    writeFileSync(join(input.design, 'ui/index.html.br'), sidecar);
    registerAsset(input.root, 'design/ui/index.html.br', sidecar);
    const files = new Map<string, string | Uint8Array>();
    gmBuildArtifacts({ manifest: input.manifest, designDir: input.design }).generateBundle.call({
      emitFile(file) {
        files.set(file.fileName, file.source);
        return file.fileName;
      },
      warn: () => {},
    });
    expect(JSON.parse(String(files.get('manifest.json')))).not.toHaveProperty('uiLibrary');
  });

  it('rejects an individual gallery file above the live-build size limit', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    writeFileSync(join(input.design, 'ui/large.png'), '');
    truncateSync(join(input.design, 'ui/large.png'), 64 * 1024 * 1024 + 1);
    expect(() => build(input)).toThrow(/too large/i);
  });

  it('does not copy linked files or folders from outside the gallery', () => {
    const input = game();
    mkdirSync(join(input.design, 'ui'));
    pointer(input.design, 'design/ui/index.html');
    writeFileSync(join(input.design, 'ui/index.html'), 'gallery');
    symlinkSync(join(input.root, 'assets.lock.json'), join(input.design, 'ui/elsewhere.json'));
    expect(() => build(input)).toThrow(/ui.library/i);
  });
});
