import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream';
import sharp from 'sharp';
import type { Rect } from './score.js';

const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.json': 'application/json',
};

/** Claude Design boards load their images from the absolute `/_blob/` path, kept in the canvas's `_blob` folder. */
export function designPath(path: string): string {
  return path.startsWith('/_blob/') ? `/docs/design/ux-canvas${path}` : path;
}

/** Blobs have no extension; browsers sniff raster images but render SVG only when it is declared. */
export function blobType(file: string): string {
  const head = readFileSync(file).subarray(0, 256).toString('utf8').trimStart();
  return /^(?:<\?xml[^>]*>\s*)?<svg\b/u.test(head) ? 'image/svg+xml' : 'application/octet-stream';
}

/** Resolve the same restricted workspace and asset paths used by the design server. */
export function designFile(root: string, urlPath: string): string {
  const workspace = realpathSync(root);
  const path = designPath(decodeURIComponent(urlPath));
  if (path.split('/').some((segment) => segment.startsWith('.'))) throw new Error('hidden path');
  const isAsset = path === '/assets-local' || path.startsWith('/assets-local/');
  const base = isAsset ? realpathSync(join(workspace, 'assets-local')) : workspace;
  const name = isAsset ? path.slice('/assets-local'.length) : path;
  let file = realpathSync(join(base, name));
  if (file !== base && !file.startsWith(base + sep)) throw new Error('outside root');
  if (statSync(file).isDirectory()) file = realpathSync(join(file, 'index.html'));
  if (file !== base && !file.startsWith(base + sep)) throw new Error('outside root');
  if (
    relative(base, file)
      .split(sep)
      .some((segment) => segment.startsWith('.'))
  )
    throw new Error('hidden path');
  return file;
}

/** Serve the workspace and its explicit assets-local mount without exposing other symlink targets. */
export async function serveDesign(root: string): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer((request, response) => {
    try {
      const file = designFile(root, new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      response.writeHead(200, { 'content-type': types[extname(file).toLowerCase()] ?? blobType(file) });
      pipeline(createReadStream(file), response, () => {});
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

/** Return a server URL only for a design source within the workspace. */
export function designUrl(server: string, root: string, source: string): string {
  const rel = relative(realpathSync(root), realpathSync(source));
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error('design source must be inside workspace');
  return new URL(rel.split(sep).map(encodeURIComponent).join('/'), server).href;
}

/**
 * The width a design source is drawn for: an artboard names its fixed width in its viewport meta
 * (`<meta name="viewport" content="width=390">`), one file per orientation. A source without one, or with
 * `width=device-width`, is responsive and defines every viewport (null).
 */
export function designWidth(html: string): number | null {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\bname\s*=\s*["']?viewport\b/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const width = /(?:^|[,;\s])width\s*=\s*(\d+)\b/i.exec(content?.[1] ?? content?.[2] ?? '');
    return width ? Number(width[1]) : null;
  }
  return null;
}

/**
 * Stop every CSS and Web Animation at `ms` of its own time: looping ones (idle sprites, pulses) are seeked there and
 * paused, finite ones (entrances) rest at their end. Run on both the design and the live game so they show one frame.
 */
export function freezeAnimations(ms: number): void {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.getComputedTiming().iterations === Infinity) {
      animation.pause();
      animation.currentTime = ms;
    } else animation.finish();
  }
}

/** Artboard annotations are unique, visible CSS-pixel boxes. Parts inside the host layer are the host's, not the game's. */
export function designParts(): Record<string, Rect> {
  const parts: Record<string, Rect> = Object.create(null) as Record<string, Rect>;
  for (const element of document.querySelectorAll('[data-part]')) {
    if (element.closest('[data-host]')) continue;
    const name = element.getAttribute('data-part')?.trim();
    if (!name || Object.hasOwn(parts, name)) throw new Error(`empty or duplicate data-part: ${name ?? ''}`);
    const box = element.getBoundingClientRect();
    parts[name] = { x: box.x, y: box.y, w: box.width, h: box.height };
  }
  return parts;
}

/** Annotate existing elements for an exported design or app that cannot be edited for parity. */
export function annotateParts(selectors: Record<string, string>): void {
  const used = new Set<Element>();
  for (const [name, selector] of Object.entries(selectors)) {
    const matches = document.querySelectorAll(selector);
    if (matches.length !== 1) throw new Error(`part ${name} matched ${matches.length} elements`);
    if (used.has(matches[0]!)) throw new Error(`part ${name} matched an already mapped element`);
    used.add(matches[0]!);
    matches[0]!.setAttribute('data-part', name);
  }
}

/** Inline CSS images have no response to verify, so reject them until a decoder is available. */
export function inlineCssImages(): string[] {
  const properties = [
    'background-image',
    'mask-image',
    '-webkit-mask-image',
    'border-image-source',
    'list-style-image',
    'content',
    'cursor',
  ];
  for (const element of document.querySelectorAll('*')) {
    for (const pseudo of [null, '::before', '::after']) {
      const style = getComputedStyle(element, pseudo);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (pseudo && (style.content === 'none' || style.content === 'normal')) continue;
      if (properties.some((property) => /data:image\//i.test(style.getPropertyValue(property))))
        return ['inline CSS image cannot be verified'];
    }
  }
  return [];
}

/** Font loading can fail even when every request returned HTTP 200. */
export async function failedFonts(required: string[] = []): Promise<string[]> {
  await document.fonts.ready;
  const errors: string[] = [];
  const loaded = new Set<string>();
  document.fonts.forEach((face) => {
    if (face.status === 'error') errors.push(`font failed to load: ${face.family}`);
    if (face.status === 'loaded') loaded.add(face.family.replace(/^['"]|['"]$/g, '').toLowerCase());
  });
  for (const font of required) if (!loaded.has(font.toLowerCase())) errors.push(`required font unavailable: ${font}`);
  return errors;
}

/** Inline or cached images may fail without producing a network response. */
export async function failedImages(): Promise<string[]> {
  const errors: string[] = [];
  for (const image of document.images) {
    const box = image.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0 || box.bottom <= 0 || box.top >= innerHeight) continue;
    if (/^data:image\//i.test(image.currentSrc || image.src)) errors.push('inline image cannot be verified');
    if (!image.complete) await image.decode().catch(() => {});
    if (!image.complete || image.naturalWidth === 0) errors.push('visible image failed to decode');
  }
  for (const image of document.querySelectorAll('svg image')) {
    const box = image.getBoundingClientRect();
    const source = image.getAttribute('href') ?? image.getAttribute('xlink:href') ?? '';
    if (box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && /^data:image\//i.test(source))
      errors.push('inline image cannot be verified');
  }
  return errors;
}

/** Detect a requested Google font that the offline fixture does not supply but visible text actually uses. */
export function unsupportedFonts(families: string[]): string[] {
  const missing = new Set(families.map((name) => name.toLowerCase()));
  const loaded = new Set<string>();
  document.fonts.forEach((face) => {
    if (face.status === 'loaded') loaded.add(face.family.replace(/^['"]|['"]$/g, '').toLowerCase());
  });
  const errors = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent?.trim() || !node.parentElement) continue;
    const element = node.parentElement;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 || rect.top >= innerHeight) continue;
    const names = getComputedStyle(element)
      .fontFamily.split(',')
      .map((name) =>
        name
          .trim()
          .replace(/^['"]|['"]$/g, '')
          .toLowerCase(),
      );
    const firstRequested = names.find((name) => missing.has(name) || name === 'fredoka' || name === 'nunito');
    if (firstRequested && missing.has(firstRequested)) errors.add(`offline font unavailable: ${firstRequested}`);
    if (firstRequested && ['fredoka', 'nunito'].includes(firstRequested) && !loaded.has(firstRequested))
      errors.add(`offline font unavailable: ${firstRequested}`);
  }
  return [...errors];
}

export function unsupportedGoogleFonts(url: URL): string[] {
  return url.searchParams
    .getAll('family')
    .map((family) => family.split(':')[0]!.replace(/\+/g, ' '))
    .filter((family) => !['fredoka', 'nunito'].includes(family.toLowerCase()));
}

/**
 * Render the artboard at a fixed CSS-pixel viewport with the supplied browser. `game` is the same still with the artboard's drawing of
 * the OGM host layer (`data-host` elements and everything inside them) hidden. The page runs on a paused clock at `clock.time`, advanced by `clock.ms` as the live game's
 * is after its first frame, with its animations frozen at that time.
 */
export async function captureDesign(
  browser: Awaited<ReturnType<typeof import('@ogm/gm-verify').launchWebkit>>,
  url: string,
  width: number,
  height: number,
  clock = { time: Date.now(), ms: 0 },
  options: {
    fontStylesheet?: string;
    parts?: Record<string, string>;
    strictResources?: boolean;
    requiredFonts?: string[];
  } = {},
): Promise<{
  image: Buffer;
  game: Buffer;
  parts: Record<string, Rect>;
  assets: Record<string, string>;
  assetsVerified: boolean;
  errors: string[];
}> {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  try {
    await context.clock.install({ time: clock.time });
    await context.clock.pauseAt(clock.time);
    const errors = new Set<string>();
    const missingFonts = new Set<string>();
    await context.route('**/*', async (route) => {
      const target = new URL(route.request().url());
      let pathname = target.pathname;
      if (options.strictResources) {
        try {
          pathname = decodeURIComponent(pathname);
        } catch {
          errors.add('invalid design resource path');
          await route.abort();
          return;
        }
      }
      if (options.strictResources && (pathname === '/assets-local' || pathname.startsWith('/assets-local/'))) {
        errors.add('app design requested host-local assets');
        await route.abort();
      } else if (target.origin === new URL(url).origin) await route.continue();
      else if (
        options.fontStylesheet &&
        target.origin === 'https://fonts.googleapis.com' &&
        target.pathname === '/css2'
      ) {
        for (const family of unsupportedGoogleFonts(target)) missingFonts.add(family);
        await route.fulfill({ status: 302, headers: { location: new URL(options.fontStylesheet, url).href } });
      } else {
        errors.add('external design resource blocked');
        await route.abort();
      }
    });
    await context.routeWebSocket('**/*', (socket) => {
      errors.add('design websocket blocked');
      socket.close();
    });
    const page = await context.newPage();
    if (options.strictResources) page.on('pageerror', (error) => errors.add(`design error: ${error.message}`));
    const assets: Record<string, string> = Object.create(null) as Record<string, string>;
    const pending: Promise<void>[] = [];
    let assetsVerified = true;
    page.on('response', (response) => {
      const resource = new URL(response.url());
      if (
        options.fontStylesheet &&
        resource.origin === 'https://fonts.googleapis.com' &&
        resource.pathname === '/css2' &&
        response.status() === 302
      )
        return;
      // The parser fetches a dc template's src (`{{c.img}}`) before support.js renders the template away.
      if (resource.origin === new URL(url).origin && decodeURIComponent(resource.pathname).includes('{{')) return;
      if (resource.origin !== new URL(url).origin || !response.ok()) {
        assetsVerified = false;
        errors.add(`design resource returned HTTP ${response.status()}: ${resource.pathname.slice(0, 160)}`);
        return;
      }
      pending.push(
        response
          .body()
          .then(async (body) => {
            const hash = createHash('sha256').update(body).digest('hex');
            if (assets[resource.pathname] && assets[resource.pathname] !== hash) {
              assetsVerified = false;
              errors.add('design resource changed during capture');
            }
            assets[resource.pathname] = hash;
            if (options.strictResources && response.request().resourceType() === 'image') {
              try {
                await sharp(body, { limitInputPixels: 16_777_216 }).raw().toBuffer();
              } catch {
                assetsVerified = false;
                errors.add(`design image failed to decode: ${resource.pathname.slice(0, 160)}`);
              }
            }
          })
          .catch(() => {
            assetsVerified = false;
            errors.add('could not read design resource');
          }),
      );
    });
    page.on('requestfailed', (request) => {
      assetsVerified = false;
      const resource = new URL(request.url());
      errors.add(
        resource.origin === new URL(url).origin
          ? `design resource request failed: ${resource.pathname.slice(0, 160)}`
          : 'external design resource blocked',
      );
    });
    const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    if (!response?.ok()) throw new Error(`design navigation failed (${response?.status() ?? 'no response'})`);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    if (options.strictResources)
      for (const error of await page.evaluate(failedFonts, options.requiredFonts ?? [])) errors.add(error);
    if (options.strictResources)
      for (const error of await page.evaluate(unsupportedFonts, [...missingFonts])) errors.add(error);
    if (options.strictResources) for (const error of await page.evaluate(failedImages)) errors.add(`design ${error}`);
    if (options.strictResources)
      for (const error of await page.evaluate(inlineCssImages)) errors.add(`design ${error}`);
    if (clock.ms > 0) await page.clock.runFor(clock.ms);
    await page.evaluate(freezeAnimations, clock.ms);
    if (options.parts) await page.evaluate(annotateParts, options.parts);
    const parts = await page.evaluate(designParts);
    const image = await page.screenshot();
    let game = image;
    if (await page.locator('[data-host]').count()) {
      /* A child that sets its own visibility would otherwise show through a hidden host wrapper. */
      await page.addStyleTag({ content: '[data-host], [data-host] * { visibility: hidden !important }' });
      game = await page.screenshot();
    }
    await Promise.all(pending);
    return { image, game, parts, assets, assetsVerified: assetsVerified && errors.size === 0, errors: [...errors] };
  } finally {
    await context.close();
  }
}
