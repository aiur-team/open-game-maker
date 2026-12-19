import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { blobType, ignoredDesignResponse } from '../src/look/parity-design-blobs.js';
import { designFile, designUrl, designWidth, serveDesign } from '../src/look/parity-design.js';
import { gm, tempDir } from './helpers.js';

it('selects a standalone fork screen for a published build and refuses local rebuilds', async () => {
  const root = tempDir('fork-parity-');
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  mkdirSync(join(root, 'review'));
  writeFileSync(
    join(root, 'review/decisions.json'),
    JSON.stringify({ screens: { board: { source: 'board.html', target: 'mock.png' } } }),
  );
  const args = ['design', 'parity', '--game', 'registered-fork', '--screen', 'board'];
  for (const local of [[], ['--dist', 'dist']]) {
    const result = await gm([...args, ...local], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('standalone game parity needs a published build');
  }
  const build = ['--build', 'build-1'];
  const published = await gm([...args, ...build], { cwd: root });
  expect(published.code).toBe(2);
  expect(published.err.join('\n')).toContain('target or design source is missing');
  expect(published.err.join('\n')).toContain('fix review/decisions.json');

  mkdirSync(join(root, '.gm/context'), { recursive: true });
  const claim = Buffer.from(JSON.stringify({ game: 'other-game' })).toString('base64url');
  writeFileSync(join(root, '.gm/context/preview.json'), JSON.stringify({ token: `${claim}.signature` }));
  const mismatched = await gm([...args, ...build], { cwd: root });
  expect(mismatched.code).toBe(2);
  expect(mismatched.err.join('\n')).toContain('requested game does not match the scoped preview game');
});

it('serves workspace artboards and the assets mount, while blocking other symlinks', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'parity-design-'));
  const root = join(temp, 'workspace');
  const assets = join(temp, 'assets');
  mkdirSync(root);
  mkdirSync(assets);
  writeFileSync(join(root, 'board.html'), 'board');
  writeFileSync(join(assets, 'art.png'), 'art');
  writeFileSync(join(temp, 'private.txt'), 'private');
  mkdirSync(join(root, '.private'));
  writeFileSync(join(root, '.private', 'secret.txt'), 'secret');
  symlinkSync(assets, join(root, 'assets-local'));
  symlinkSync(join(temp, 'private.txt'), join(root, 'escape.txt'));
  symlinkSync(join(root, '.private', 'secret.txt'), join(root, 'secret.txt'));
  const server = await serveDesign(root);
  try {
    expect(await (await fetch(designUrl(server.url, root, join(root, 'board.html')))).text()).toBe('board');
    expect(await (await fetch(new URL('/assets-local/art.png', server.url))).text()).toBe('art');
    expect((await fetch(new URL('/escape.txt', server.url))).status).toBe(404);
    expect((await fetch(new URL('/secret.txt', server.url))).status).toBe(404);
    expect(() => designUrl(server.url, root, join(root, 'escape.txt'))).toThrow();
  } finally {
    await server.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

it('reads the fixed width an artboard is drawn for, so other viewports are not-designed rather than failed', () => {
  /* Blobs' portrait select artboard: a landscape capture of it can never match. */
  expect(designWidth('<meta charset="utf-8">\n<meta name="viewport" content="width=390, initial-scale=1">')).toBe(390);
  expect(designWidth(`<meta content='width=844' name=viewport>`)).toBe(844);
  /* Responsive sources define every viewport. */
  expect(designWidth('<meta name="viewport" content="width=device-width, initial-scale=1">')).toBeNull();
  expect(designWidth('<style>body{min-width:390px}</style><div data-part="board"></div>')).toBeNull();
});

it('serves a board image from the canvas blob folder at its absolute /_blob/ path', () => {
  const root = tempDir('design-blob-');
  mkdirSync(join(root, 'docs/design/ux-canvas/_blob'), { recursive: true });
  writeFileSync(join(root, 'docs/design/ux-canvas/_blob/abc'), 'image');
  expect(designFile(root, '/_blob/abc')).toBe(join(realpathSync(root), 'docs/design/ux-canvas/_blob/abc'));
  expect(() => designFile(root, '/_blob/../../../../package.json')).toThrow();
  /* An extensionless SVG blob must be declared as SVG or the board's image cannot decode. */
  expect(blobType(join(root, 'docs/design/ux-canvas/_blob/abc'))).toBe('application/octet-stream');
  writeFileSync(join(root, 'docs/design/ux-canvas/_blob/svg'), '<?xml version="1.0"?>\n<svg xmlns="x"></svg>');
  expect(blobType(join(root, 'docs/design/ux-canvas/_blob/svg'))).toBe('image/svg+xml');
});

it('ignores only unrendered dc template sources and the local font redirect', () => {
  const page = 'http://127.0.0.1:9/docs/design/ux-canvas/project/TicketChat.dc.html';
  expect(ignoredDesignResponse(new URL('http://127.0.0.1:9/project/%7B%7Bc.img%7D%7D'), 404, page)).toBe(true);
  expect(ignoredDesignResponse(new URL('http://127.0.0.1:9/_blob/missing'), 404, page)).toBe(false);
  const fonts = new URL('https://fonts.googleapis.com/css2?family=Nunito');
  expect(ignoredDesignResponse(fonts, 302, page, '/fonts.css')).toBe(true);
  expect(ignoredDesignResponse(fonts, 302, page)).toBe(false);
});
