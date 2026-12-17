// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { checkIndexRefs, indexReferences } from '../tools/check-index-refs.mjs';
import viteConfig, { townBakePoster } from '../vite.config';

const tool = fileURLToPath(new URL('../tools/check-index-refs.mjs', import.meta.url));
const source = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
const HASH = '0123456789ab';
const scratch: string[] = [];

function payload(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-index-refs-'));
  scratch.push(dir);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

const transform = (hash: string) => townBakePoster(hash).transformIndexHtml as (html: string) => string;
const posterHtml = transform(HASH);

// A staged town as town.sh leaves it: the bake under /town-bake/<hash>/, nothing at /town/models/bake/ (#3003), plus
// every other file the app's index.html names, so only the poster URLs decide the result. Netlify's SPA rule is there
// too, as redirects.mjs writes it.
function stagedTown(indexHtml: string) {
  const built = posterHtml(source);
  const files: Record<string, string> = {
    'index.html': indexHtml,
    '_threaded/index.html': '',
    _redirects: '/*  /index.html  200\n',
  };
  for (const url of indexReferences(built)) files[new URL(url, 'http://x/').pathname.slice(1)] = 'asset';
  return payload(files);
}

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

describe('index.html references in the deploy payload (#3306)', () => {
  it('fails the pre-hash poster path that the SPA fallback would answer with HTML', () => {
    const problems = checkIndexRefs(stagedTown(source));
    expect(problems).toEqual([
      'index.html: /town/models/bake/poster-portrait.webp is not in the payload (the SPA fallback would serve it)',
      'index.html: /town/models/bake/poster-landscape.webp is not in the payload (the SPA fallback would serve it)',
      'index.html: /town/models/bake/poster-portrait.webp is not in the payload (the SPA fallback would serve it)',
      'index.html: /town/models/bake/poster-landscape.webp is not in the payload (the SPA fallback would serve it)',
    ]);
    const cli = spawnSync(process.execPath, [tool, stagedTown(source)], { encoding: 'utf8' });
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain('/town/models/bake/poster-portrait.webp');
  });

  it('passes once the build names the staged bake hash in every poster reference', () => {
    const built = posterHtml(source);
    expect(built).not.toContain('/town/models/bake/');
    expect(indexReferences(built)).toEqual(
      expect.arrayContaining([`/town-bake/${HASH}/poster-portrait.webp`, `/town-bake/${HASH}/poster-landscape.webp`]),
    );
    expect(checkIndexRefs(stagedTown(built))).toEqual([]);
    expect(spawnSync(process.execPath, [tool, stagedTown(built)]).status).toBe(0);
  });

  it('keeps the old path when no town is staged (CI builds)', () => {
    expect(transform('')(source)).toBe(source);
  });

  it('is wired into the app build, and deploy.sh runs the check before the preview stage and the upload', () => {
    const plugins = (viteConfig.plugins ?? []).flat(Infinity) as { name?: string }[];
    expect(plugins.map((plugin) => plugin?.name)).toContain('ogm-town-bake-poster');
    const deploy = readFileSync(fileURLToPath(new URL('../tools/deploy.sh', import.meta.url)), 'utf8');
    const check = deploy.indexOf('check-index-refs.mjs" "$DEPLOY_DIR"');
    expect(check).toBeGreaterThan(deploy.indexOf('cp -R "$ROOT/apps/web/dist/." "$DEPLOY_DIR/"'));
    expect(check).toBeLessThan(deploy.indexOf('cp -R "$DEPLOY_DIR" "$STAGE_DIR"'));
  });

  it('reads srcset, skips external URLs, and rejects directories, HTML pages and forced redirects', () => {
    const html = [
      '<link href="https://fonts.example/css?a=1&amp;b=2" rel="stylesheet">',
      '<img src="data:image/png;base64,AA" srcset="/a.webp 1x, /b.webp 2x">',
      '<script src="//cdn.example/x.js"></script>',
      '<link rel="icon" href="/dir">',
      '<a href="/page.html"></a>',
      '<img src="/forced.png">',
      '<img src="/gone.png">',
    ].join('\n');
    expect(indexReferences(html)).toEqual(['/a.webp', '/b.webp', '/dir', '/page.html', '/forced.png', '/gone.png']);
    const dir = payload({
      'index.html': html,
      '_threaded/index.html': '',
      'a.webp': '',
      'dir/index.html': '',
      'page.html': '',
      'forced.png': '',
      'gone.png': '',
      _redirects: '/forced.png /index.html 200!\n/gone.png /gone.png 404!\n',
    });
    expect(checkIndexRefs(dir)).toEqual([
      'index.html: /b.webp is not in the payload (the SPA fallback would serve it)',
      'index.html: /dir is not in the payload (the SPA fallback would serve it)',
      'index.html: /page.html is an HTML page, not an asset',
      'index.html: /forced.png is rewritten by _redirects',
      'index.html: /gone.png is rewritten by _redirects',
    ]);
  });

  it('also checks the threaded copy of the app shell, which every build emits', () => {
    const dir = payload({ 'index.html': '', '_threaded/index.html': '<img src="missing.png">' });
    expect(checkIndexRefs(dir)).toEqual([
      '_threaded/index.html: missing.png is not in the payload (the SPA fallback would serve it)',
    ]);
    expect(checkIndexRefs(payload({ 'index.html': '' }))).toEqual(['_threaded/index.html: missing']);
  });
});
