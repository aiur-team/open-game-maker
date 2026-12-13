import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { offlineCsp, type OfflinePage } from '@gm/host/offline-export';
import type { OfflineFiles } from '@gm/host/offline-frame';
import { build, type Loader, type Plugin } from 'esbuild';

import { cspProblemsInHtml, htmlAttributes } from '../csp-check.js';

const CSS_MEDIA: Record<string, Loader> = Object.fromEntries(
  ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.woff', '.woff2', '.ttf'].map((ext) => [ext, 'dataurl']),
);
const packageRoot = fileURLToPath(new URL('../../', import.meta.url));

function bundlePath(root: string, directory: string, source: string): string {
  if (!source || source.startsWith('//') || /^[a-z][a-z\d+.-]*:/iu.test(source) || /[?#\\]/u.test(source)) {
    throw new Error(`The offline build cannot load ${source || 'an empty URL'}`);
  }
  let path: string;
  try {
    path = decodeURIComponent(source);
  } catch {
    throw new Error(`Invalid offline resource path ${source}`);
  }
  if (path.startsWith('//') || /[\\\p{Cc}]/u.test(path)) throw new Error(`Invalid offline resource path ${source}`);
  const absolute = path.startsWith('/') ? resolve(root, `.${path}`) : resolve(directory, path);
  if (!absolute.startsWith(`${root}${sep}`)) throw new Error(`Offline resource is outside the build: ${source}`);
  return absolute;
}

function sealedImports(root: string): Plugin {
  return {
    name: 'offline-archive-inputs',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ kind, path, resolveDir }) => {
        if (kind === 'entry-point') return;
        if (/^data:/iu.test(path)) {
          return { errors: [{ text: 'Authored data URLs do not identify an approved export asset' }] };
        }
        if (!path.startsWith('.') && !path.startsWith('/') && kind !== 'url-token' && kind !== 'import-rule') {
          return { errors: [{ text: `Unbundled or remote import cannot run offline: ${path}` }] };
        }
        try {
          return { path: bundlePath(root, resolveDir, path) };
        } catch (error) {
          return { errors: [{ text: (error as Error).message }] };
        }
      });
      builder.onLoad({ filter: /\.css$/ }, async ({ path }) => {
        const contents = await readFile(path, 'utf8');
        if (/(?:url\(\s*['"]?\s*|@import\s+['"]\s*)data:/iu.test(contents)) {
          return { errors: [{ text: 'A stylesheet contains an inline data URL without an approved asset record' }] };
        }
        return { contents, loader: 'css', resolveDir: dirname(path) };
      });
    },
  };
}

function inlineAsset(root: string, files: OfflineFiles, source: string): string {
  if (/^data:/iu.test(source)) throw new Error('Inline static media does not identify an approved export asset');
  const path = bundlePath(root, root, source).slice(root.length);
  const file = files[path.split(sep).join('/')];
  if (!file || !/^(?:audio|image|video)\//u.test(file.contentType)) {
    throw new Error(`Static media is not in the approved offline inventory: ${source}`);
  }
  return `data:${file.contentType};base64,${file.base64}`;
}

export async function bundleOfflinePage(
  root: string,
  identity: { gameId: string; buildId: string; title: string },
  files: OfflineFiles,
): Promise<string> {
  const index = await readFile(resolve(root, 'index.html'), 'utf8');
  const inlineStyles = Array.from(
    index.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>|\bstyle\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+)/giu),
    (match) => match[1] ?? match[2] ?? '',
  );
  if (inlineStyles.some((style) => /(?:url\s*\(|@import\b)/iu.test(style))) {
    throw new Error('Use a bundled stylesheet for media URLs instead of inline CSS in index.html');
  }
  const problems = cspProblemsInHtml(index);
  if (problems.length) throw new Error(`Cannot export index.html: ${problems.join(', ')}`);
  if (
    /<base\b|<meta\b[^>]*http-equiv\s*=/iu.test(index) ||
    !/<head\b[^>]*>/iu.test(index) ||
    !/<\/body\s*>/iu.test(index)
  ) {
    throw new Error('Offline export requires head and body elements and no base or HTTP-equivalent metadata');
  }
  const scripts: string[] = [];
  const styles: string[] = [];
  const html = index
    .replace(/<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?<\/script\s*>/giu, (_tag, attrs: string) => {
      const source = htmlAttributes(attrs).get('src');
      if (!source) throw new Error('Offline export requires script files from the game build');
      scripts.push(bundlePath(root, root, source));
      return '';
    })
    .replace(/<link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/giu, (_tag, attributes: string) => {
      const attrs = htmlAttributes(attributes);
      const source = attrs.get('href');
      if (attrs.get('rel')?.toLowerCase() === 'stylesheet' && source) styles.push(bundlePath(root, root, source));
      if (attrs.get('rel')?.toLowerCase() === 'icon' && source) {
        return `<link rel="icon" href="${inlineAsset(root, files, source)}">`;
      }
      return '';
    })
    .replace(/<(?:img|audio|video|source|track|input)\b(?:[^>"']|"[^"]*"|'[^']*')*>/giu, (tag) => {
      if (/\bsrcset\s*=/iu.test(tag)) throw new Error('Offline export requires a single source for static media');
      return tag.replace(
        /(\s(?:src|poster)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/giu,
        (_match, attribute: string, value: string) => {
          const source = value.replace(/^["']|["']$/gu, '');
          return `${attribute}"${inlineAsset(root, files, source)}"`;
        },
      );
    });
  if (scripts.length === 0) throw new Error('Offline export requires a browser script entry in index.html');

  const game = await build({
    absWorkingDir: root,
    stdin: {
      contents: [...styles, ...scripts]
        .map((path) => `import ${JSON.stringify(`./${path.slice(root.length + 1)}`)};`)
        .join('\n'),
      resolveDir: root,
    },
    plugins: [sealedImports(root)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    outfile: resolve(root, 'bundle.js'),
    write: false,
    logLevel: 'silent',
    loader: CSS_MEDIA,
    // The sandbox's location is about:srcdoc. Browser builds use these URLs as asset bases.
    define: {
      'import.meta.url': 'document.baseURI',
      'location.href': 'document.baseURI',
      'window.location.href': 'document.baseURI',
      'globalThis.location.href': 'document.baseURI',
    },
    metafile: true,
  });
  const gameScript = game.outputFiles.find(({ path }) => extname(path) === '.js')?.text;
  if (!gameScript?.includes('__gmOfflineExport')) {
    throw new Error('Build the game with an SDK that supports offline exports before running this command');
  }
  const scriptOutput = Object.entries(game.metafile.outputs).find(([path]) => extname(path) === '.js')?.[1];
  if (!scriptOutput || scriptOutput.exports.length > 0 || scriptOutput.imports.length > 0) {
    throw new Error('A standalone offline script cannot retain module imports or exports');
  }
  const css = game.outputFiles.find(({ path }) => extname(path) === '.css')?.text ?? '';
  const [frame, host] = await Promise.all([
    browserScript(
      'import { installOfflineResources } from "@gm/host/offline-frame"; installOfflineResources(window.__gmOfflineFiles); delete window.__gmOfflineFiles;',
    ),
    browserScript(
      'import { mountOfflineExport } from "@gm/host/offline-export"; mountOfflineExport(document.querySelector("main"), document.querySelector("[role=status]"), window.__gmOfflinePage, document.currentScript.nonce); delete window.__gmOfflinePage;',
    ),
  ]);
  const page: OfflinePage = {
    gameId: identity.gameId,
    buildId: identity.buildId,
    html: html.replace(/<\/head\s*>/iu, (tag) => `<style>${css}</style>${tag}`),
    gameScript,
    frameScript: frame,
    files,
  };
  const payload = JSON.stringify(page).replaceAll('<', '\\u003c');
  const credits = Buffer.from(files['/credits.json']?.base64 ?? '', 'base64')
    .toString('utf8')
    .replaceAll('<', '\\u003c');
  const nonce = createHash('sha256').update(payload).digest('base64');
  const title = identity.title.replace(/[&<>]/gu, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!);
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="${offlineCsp(nonce, 'frame-src about:')}">` +
    `<title>${title}</title><style>html,body,main{width:100%;height:100%;margin:0}main{position:absolute;inset:0}p{position:relative;width:max-content;margin:1rem;font:1rem system-ui}</style></head>` +
    `<body><main aria-label="Offline game"></main><p role="status">Loading game</p>` +
    `<script nonce="${nonce}" type="application/json" id="ogm-offline-credits">${credits}</script>` +
    `<script nonce="${nonce}">window.__gmOfflinePage=${payload};${host}</script></body></html>\n`
  );
}

async function browserScript(source: string): Promise<string> {
  const result = await build({
    absWorkingDir: packageRoot,
    stdin: { contents: source, resolveDir: packageRoot },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  });
  return result.outputFiles[0]!.text;
}
