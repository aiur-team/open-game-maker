import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { prepareAssetDocument } from './asset-document.js';

const root = 'https://games.example.test/r/game/build/';

it.each(['stub-game', 'qa-game'])('loads the %s QA fixture without fetching its favicon', (fixture) => {
  const html = readFileSync(join(process.cwd(), '../gm-verify/fixtures', fixture, 'index.html'), 'utf8');
  const result = prepareAssetDocument(html, root);
  expect(result.scripts.length).toBeGreaterThan(0);
  expect(result.markup).not.toMatch(/<link\b[^>]*\brel=["']icon["']/iu);
  expect(result.resources.some((resource) => resource.src.includes('data:,'))).toBe(false);
});

it.each(['icon', 'shortcut icon', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'mask-icon'])(
  'drops %s links before they can fetch or execute anything',
  (rel) => {
    const result = prepareAssetDocument(`<link rel="${rel}" href="https://other.test/icon.png" onload="bad()">`, root);
    expect(result.markup).not.toContain('link');
    expect(result.markup).not.toContain('other.test');
    expect(result.resources).toEqual([]);
  },
);

it('drops preload hints and keeps the script that consumes the preloaded asset', () => {
  const result = prepareAssetDocument(
    '<link rel="preload" as="script" href="./entry.js"><script src="./entry.js"></script>',
    root,
  );
  expect(result.markup).not.toContain('<link');
  expect(result.resources).toEqual([]);
  expect(result.scripts.map(({ src }) => src)).toEqual([`${root}entry.js`]);
});

it('keeps embedded image bytes inertly inside an authenticated document', () => {
  const result = prepareAssetDocument(
    '<img src="data:image/png;base64,aGVsbG8="><style>body{background:url(data:image/png;base64,aGVsbG8=)}</style>',
    root,
  );
  expect(result.markup).toContain('data:image/png;base64,aGVsbG8=');
  expect(result.resources).toHaveLength(1);
  expect(() => prepareAssetDocument('<img src="data:text/html,hello">', root)).toThrow();
});

it('accepts the observer and preview scripts games-host inserts before the explicit head', () => {
  const html =
    '<!doctype html><script src="./observer.js"></script><script src="./preview.js"></script><html><head><title>Game</title></head><body><script src="./game.js"></script></body></html>';
  const result = prepareAssetDocument(html, root);
  expect(result.scripts.map((script) => script.src)).toEqual([
    `${root}observer.js`,
    `${root}preview.js`,
    `${root}game.js`,
  ]);
  expect(result.markup).toContain('<title>Game</title>');
});

it('removes inline CSS assets until they are rewritten by the authenticated loader', () => {
  const html = `<style>body{background:url('scene.png')}</style><img src="cover.png" style="background:url('café scene.png')">`;
  const result = prepareAssetDocument(html, root);
  expect(result.resources.filter((resource) => resource.kind === 'inline-style')).toEqual([
    expect.objectContaining({ css: "body{background:url('scene.png')}", inlineTarget: 'element' }),
    expect.objectContaining({ css: "background:url('café scene.png')", inlineTarget: 'attribute' }),
  ]);
  expect(result.markup).not.toContain('scene.png');
  expect(result.markup).not.toContain('cover.png');
});

it('defers a scoped inline font until the authenticated loader rewrites it', () => {
  const css = `@font-face { font-family: Game; src: local('Game'), url('./game.woff2') format('woff2') tech(variations); }`;
  const result = prepareAssetDocument(`<style>${css}</style>`, root);
  expect(result.resources).toEqual([expect.objectContaining({ kind: 'inline-style', css, inlineTarget: 'element' })]);
  expect(result.markup).not.toContain('game.woff2');
  expect(() =>
    prepareAssetDocument(`<style>${css.replace('./game.woff2', 'https://other.test/game.woff2')}</style>`, root),
  ).toThrow('outside selected build');
});

it('accepts resource-free inline CSS with color, calculation, transform and media functions', () => {
  const html = `<style>/* ordinary styles */ @media (max-width: 600px) {
    body { background: rgb(20 30 40 / 50%); width: calc(100% - 2px); transform: translateX(3px) rotate(5deg) }
  }</style><div style="color: rgba(1, 2, 3, 0.5); width: min(20px, 100%)">safe</div>`;
  const result = prepareAssetDocument(html, root);
  expect(result.markup).toContain('rgb(20 30 40 / 50%)');
  expect(result.markup).toContain('calc(100% - 2px)');
  expect(result.markup).toContain('rgba(1, 2, 3, 0.5)');
});

it('accepts custom-property substitutions, safe environment values and non-resource attributes', () => {
  const html = `<style>:root{--accent:rgb(4 5 6);--size:10px}
    body{color:var(--accent, #fff);width:calc(var(--size) * 2);padding:env(safe-area-inset-top, 0px)}
    p:after{content:attr(data-label)}</style><div style="color:var(--accent);width:attr(data-width px, 30px)"></div>`;
  const result = prepareAssetDocument(html, root);
  expect(result.markup).toContain('var(--accent, #fff)');
  expect(result.markup).toContain('env(safe-area-inset-top, 0px)');
  expect(result.markup).toContain('attr(data-label)');
});

it.each([
  '<style>body{background:U\\52L("/secret")}</style>',
  '<style>body{background:image-set("/secret.png" 1x)}</style>',
  '<style>body{background:var(--secret, url(/secret))}</style>',
  '<style>body{background:env(secret, u\\72 l("/secret"))}</style>',
  '<style>body{background:var(--secret, image-set("/secret.png" 1x))}</style>',
  '<style>body{background:attr(data-image url)}</style>',
  '<style>body{background:attr(data-image \\75rl)}</style>',
  '<style>body{background:attr(data-image type(<url>))}</style>',
  '<style>@\\69mport "/secret.css";</style>',
  '<style>@media screen {a{color:red}</style>',
  '<style>body{color:rgb(1,2,3}</style>',
  '<style>body{color:red; /* unterminated</style>',
  '<div style="background: u\\72 l(\'/secret\')"></div>',
])('rejects unsafe or malformed inline CSS: %s', (html) => {
  expect(() => prepareAssetDocument(html, root)).toThrow();
});

it('bounds individual and cumulative inline CSS before parsing', () => {
  expect(() => prepareAssetDocument(`<style>${' '.repeat(128 * 1024 + 1)}</style>`, root)).toThrow('inline CSS');
  expect(() =>
    prepareAssetDocument(
      Array(5)
        .fill(`<style>${' '.repeat(110 * 1024)}</style>`)
        .join(''),
      root,
    ),
  ).toThrow('inline CSS');
});

it('rejects a document with excessive markup before allocating a tree', () => {
  expect(() => prepareAssetDocument('<i></i>'.repeat(10_001), root)).toThrow('too many game document elements');
});

it('extracts scripts in document order with inert, unforgeable position markers', () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>body { margin: 0; }</style>
    <!--ogm-script:0--><script src="./observer.js"></script></head><body><canvas id="game"></canvas>
    <script>window.before = true;</script><script type="module" src="./entry.js"></script></body></html>`;
  const result = prepareAssetDocument(html, root);
  expect(result.scripts).toEqual([
    { kind: 'classic', src: `${root}observer.js`, marker: 'ogm-script:0', sourceOffset: expect.any(Number) },
    { kind: 'classic', source: 'window.before = true;', marker: 'ogm-script:1', sourceOffset: expect.any(Number) },
    { kind: 'module', src: `${root}entry.js`, marker: 'ogm-script:2', sourceOffset: expect.any(Number) },
  ]);
  expect(result.markup).not.toMatch(/<script\b/iu);
  expect(result.markup.match(/<!--ogm-script:0-->/gu)).toHaveLength(1);
  expect(result.markup.indexOf('ogm-script:0')).toBeLessThan(result.markup.indexOf('ogm-script:1'));
  expect(result.markup.indexOf('ogm-script:1')).toBeLessThan(result.markup.indexOf('ogm-script:2'));
  expect(result.markup).toContain('<canvas id="game"></canvas>');
});

it.each([
  '<img src="https://other.test/x">',
  '<link rel="stylesheet" href="/leak.css">',
  '<iframe src="/secret"></iframe>',
  '<svg><image href="/secret"></image></svg>',
  '<meta http-equiv="refresh" content="0;url=https://other.test">',
  '<div style="background: url(/secret)"></div>',
  '<style>@import "/secret.css";</style>',
  '<style>div { background: u\\72l(/secret); }</style>',
  '<div onclick="fetch(\'/secret\')"></div>',
  '<script src="https://other.test/x.js"></script>',
  '<script async src="https://other.test/x.js"></script>',
  '<script type="importmap">{}</script>',
])('rejects unsupported network or execution behavior: %s', (html) => {
  expect(() => prepareAssetDocument(html, root)).toThrow();
});

it('rejects malformed script attributes and invalid roots', () => {
  expect(() => prepareAssetDocument('<script src="./entry.js">ignored</script>', root)).toThrow();
  expect(() => prepareAssetDocument('<script src="../../other.js"></script>', root)).toThrow();
  expect(() => prepareAssetDocument('<p>safe</p>', 'https://games.example.test/g/a')).toThrow();
});

it('preserves the effective timing of scoped scripts without active script markup', () => {
  const result = prepareAssetDocument(
    '<script defer src="./defer.js"></script><script async defer src="./async.js"></script><script type="module" async>export {}</script><script async defer>window.test = true</script>',
    root,
  );
  expect(result.scripts.map((script) => script.timing)).toEqual(['defer', 'async', 'async', undefined]);
  expect(result.markup).not.toContain('<script');
});

it('retains integrity and anonymous cross-origin metadata for a scoped module', () => {
  const result = prepareAssetDocument(
    '<script type="module" crossorigin src="./assets/app.js" integrity="sha256-test"></script>',
    root,
  );
  expect(result.scripts[0]).toMatchObject({
    kind: 'module',
    src: `${root}assets/app.js`,
    crossOrigin: 'anonymous',
    integrity: 'sha256-test',
  });
  expect(() => prepareAssetDocument('<script crossorigin="use-credentials" src="./app.js"></script>', root)).toThrow();
});

it('extracts Vite stylesheet and modulepreload resources without leaving active links', () => {
  const result = prepareAssetDocument(
    '<link rel="stylesheet" href="./assets/game.css" media="screen" integrity="sha256-test"><link rel="modulepreload" crossorigin href="./assets/vendor.js"><script type="module" src="./entry.js"></script>',
    root,
  );
  expect(result.resources).toEqual([
    expect.objectContaining({
      kind: 'stylesheet',
      rel: 'stylesheet',
      src: `${root}assets/game.css`,
      media: 'screen',
      integrity: 'sha256-test',
    }),
    expect.objectContaining({
      kind: 'modulepreload',
      rel: 'modulepreload',
      src: `${root}assets/vendor.js`,
      crossOrigin: 'anonymous',
    }),
  ]);
  expect(result.markup).not.toMatch(/<(?:link|script)\b|\bhref=/iu);
  for (const item of result.resources) expect(result.markup).toContain(`<!--${item.marker}-->`);
  expect(result.scripts).toHaveLength(1);
});

it('removes image and media URL attributes while preserving resource markers and attributes', () => {
  const result = prepareAssetDocument(
    '<img id="cover" src="./cover.png" alt="cover"><video controls src="./trailer.mp4" poster="./poster.webp"><source src="./clip.webm" type="video/webm"></video><audio src="./song.mp3"></audio>',
    root,
  );
  expect(result.resources.map(({ kind, attribute, src }) => ({ kind, attribute, src }))).toEqual([
    { kind: 'image', attribute: 'src', src: `${root}cover.png` },
    { kind: 'media', attribute: 'src', src: `${root}trailer.mp4` },
    { kind: 'poster', attribute: 'poster', src: `${root}poster.webp` },
    { kind: 'media', attribute: 'src', src: `${root}clip.webm` },
    { kind: 'media', attribute: 'src', src: `${root}song.mp3` },
  ]);
  expect(result.markup).not.toMatch(/\b(?:src|poster)\s*=/iu);
  expect(result.markup).toContain('alt="cover"');
  expect(result.resources[1]!.marker).toBe(result.resources[2]!.marker);
  for (const item of result.resources) expect(result.markup).toContain(`data-ogm-resource="${item.marker}"`);
});

it('accepts same-origin shared pack resources without accepting arbitrary paths', () => {
  const name = `${'a'.repeat(64)}.webp`;
  const result = prepareAssetDocument(`<img src="/a/${name}">`, root);
  expect(result.resources[0]?.src).toBe(`https://games.example.test/a/${name}`);
  expect(() => prepareAssetDocument('<img src="/a/not-a-hash.webp">', root)).toThrow('outside selected build');
  expect(prepareAssetDocument(`<script src="/a/${name}"></script>`, root).scripts[0]?.src).toBe(
    `https://games.example.test/a/${name}`,
  );
});

it.each([
  '<img src="./a.png" srcset="./b.png 2x">',
  '<img src="https://other.test/a.png">',
  '<img src="./a.png" data-ogm-resource="ogm-resource:0">',
  '<div data-ogm-resource="ogm-resource:0"></div><img src="./a.png">',
  '<video poster="../../other.png"></video>',
  '<source src="./a.mp4">',
  '<link rel="stylesheet" href="./a.css" onload="alert(1)">',
  '<link rel="stylesheet" href="./a.css" crossorigin="use-credentials">',
  '<video src="./a.mp4" autoplay onplay="alert(1)"></video>',
])('fails closed on unsupported resource markup: %s', (html) => {
  expect(() => prepareAssetDocument(html, root)).toThrow();
});

it('keeps inline SVG icons, which a game uses for its HUD before any of its code runs', () => {
  const result = prepareAssetDocument(
    '<svg viewBox="0 0 8 8" aria-hidden="true"><defs><linearGradient id="half"><stop offset=".5" class="on"/></linearGradient></defs><g fill="none" stroke="currentColor"><path d="M0 0h8" fill="url(#half)"/></g></svg>',
    root,
  );
  expect(result.markup).toContain('<linearGradient id="half">');
  expect(result.markup).toContain('fill="url(#half)"');
  expect(result.resources).toEqual([]);
});

it('accepts what drawing tools export', () => {
  const svg =
    '<svg version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xml:space="preserve"><path style="fill:url(#g);stroke:red" shape-rendering="crispEdges"/></svg>';
  expect(() => prepareAssetDocument(svg, root)).not.toThrow();
});

it.each([
  '<svg><path xlink:href="#a"/></svg>',
  '<svg><image href="./a.png"/></svg>',
  '<svg><use href="./a.svg#icon"/></svg>',
  '<svg><script>alert(1)</script></svg>',
  '<svg><style>path{}</style></svg>',
  '<svg><foreignObject></foreignObject></svg>',
  '<svg onload="alert(1)"></svg>',
  '<svg><path fill="url(https://other.test/a.svg#p)"/></svg>',
  '<svg><path fill="u\\72l(./a.png)"/></svg>',
  '<svg style="background:url(./a.png)"></svg>',
])('rejects SVG that could load or run something: %s', (html) => {
  expect(() => prepareAssetDocument(html, root)).toThrow('unsupported');
});
