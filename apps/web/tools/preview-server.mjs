#!/usr/bin/env node
// Internal app preview (#1660): serve a build staged by `deploy.sh --stage <dir>` the way Netlify serves the deployed
// app (the same _redirects rules from redirects.mjs and the build's _headers), with /api, /auth and the web shell
// proxied to this host's API. Binds 127.0.0.1 only; `ogm-ingress.sh` puts a tailnet-only `tailscale serve` in front.
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { dirname, extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { pathToFileURL, URL } from 'node:url';

import { renderRedirects } from './redirects.mjs';

/** `from to status[!]` lines; rules whose source is a whole origin (alias 301s) never match a path, so they are dropped. */
export function parseRedirects(text) {
  return text
    .split('\n')
    .map((line) => line.trim().split(/\s+/u))
    .filter(([from, to, status]) => from?.startsWith('/') && to && status)
    .map(([from, to, status]) => ({ from, to, status: Number.parseInt(status, 10), force: status.endsWith('!') }));
}

/** Netlify path matching: literal segments, `:name` for one segment, a trailing `*` for the rest (`:splat`, which may
 * be empty: `/news/*` matches `/news`, as on Netlify). */
export function matchRule(from, path) {
  const pattern = from.split('/').filter(Boolean);
  const parts = path.split('/').filter(Boolean);
  const params = {};
  for (let i = 0; i < pattern.length; i += 1) {
    const segment = pattern[i];
    if (segment === '*' && i === pattern.length - 1) {
      params.splat = parts.slice(i).join('/');
      return params;
    }
    if (i >= parts.length) return undefined;
    if (segment.startsWith(':')) params[segment.slice(1)] = parts[i];
    else if (segment !== parts[i]) return undefined;
  }
  return parts.length === pattern.length ? params : undefined;
}

const fill = (to, params) => to.replace(/:([a-z]+)/giu, (whole, name) => params[name] ?? whole);

/** The first matching rule wins; a rule without `!` yields to a static file at the same path, as on Netlify. */
export function resolveRequest(rules, path, isFile) {
  for (const rule of rules) {
    const params = matchRule(rule.from, path);
    if (!params) continue;
    if (!rule.force && isFile(path)) break;
    const to = fill(rule.to, params);
    if (/^https?:\/\//u.test(to)) return { kind: 'proxy', to };
    if (rule.status === 301 || rule.status === 302) return { kind: 'redirect', to, status: rule.status };
    return { kind: 'file', path: to, status: rule.status };
  }
  return { kind: 'file', path, status: 200 };
}

/** `_headers`: an unindented path pattern, then indented `Name: value` lines for it. */
export function parseHeaders(text) {
  const blocks = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    if (!/^\s/u.test(line)) blocks.push({ pattern: line.trim(), headers: {} });
    else if (blocks.length) {
      const at = line.indexOf(':');
      if (at > 0) blocks.at(-1).headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return blocks;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8',
};

export function createPreviewServer({ dir, api, origin }) {
  const current = resolve(dir);
  const apiTarget = new URL(api);
  let releaseRoot;
  let rules = [];
  let headerBlocks = [];
  const staticFile = (root, path) => {
    try {
      const file = resolve(root, `.${decodeURIComponent(path)}`);
      if (file !== root && !file.startsWith(root + sep)) return undefined;
      const stat = statSync(file, { throwIfNoEntry: false });
      if (stat?.isFile()) return file;
      const index = join(file, 'index.html');
      return stat?.isDirectory() && existsSync(index) ? index : undefined;
    } catch {
      // Invalid paths and files the server cannot inspect are static misses.
      return undefined;
    }
  };
  const retainedAsset = (root, path) => {
    if (root === current || !/^\/assets\/[\w.-]+-[\w-]{8}\.[\w.]+$/u.test(path)) return undefined;
    const releases = dirname(current);
    let entries;
    try {
      entries = readdirSync(releases, { withFileTypes: true });
    } catch {
      return undefined;
    }
    for (const entry of entries) {
      // Include the earlier manual preview directory names. Pending stages start with .pending.
      if (!entry.isDirectory() || !/^(?:build\.[0-9a-f]{12}\.[\w]+|[0-9a-f]{12})$/u.test(entry.name)) continue;
      const prior = join(releases, entry.name);
      if (prior === root) continue;
      const asset = staticFile(prior, path);
      if (asset) return asset;
    }
    return undefined;
  };

  return createServer((req, res) => {
    // The publisher swaps the current symlink. Use one release for routing, headers, and files in this response.
    let root;
    try {
      root = realpathSync(current);
    } catch {
      return res.writeHead(503, { 'cache-control': 'no-store' }).end('preview: no build available\n');
    }
    if (root !== releaseRoot) {
      try {
        const headerFile = join(root, '_headers');
        const headers = existsSync(headerFile) ? parseHeaders(readFileSync(headerFile, 'utf8')) : [];
        const redirectsFile = join(root, '_redirects');
        rules = parseRedirects(
          existsSync(redirectsFile) ? readFileSync(redirectsFile, 'utf8') : renderRedirects(api, origin),
        );
        headerBlocks = headers;
      } catch {
        return res.writeHead(503, { 'cache-control': 'no-store' }).end('preview: build routing unavailable\n');
      }
      releaseRoot = root;
    }
    const url = new URL(req.url ?? '/', 'http://preview.invalid');
    let requestedFile;
    const findRequestedFile = () => {
      if (requestedFile === undefined) {
        requestedFile = staticFile(root, url.pathname) ?? retainedAsset(root, url.pathname) ?? null;
      }
      return requestedFile;
    };
    const target = resolveRequest(rules, url.pathname, (path) => path !== '/' && findRequestedFile() !== null);
    if (target.kind === 'redirect') {
      res.writeHead(target.status, { location: target.to });
      return res.end();
    }
    if (target.kind === 'proxy') {
      const upstream = new URL(apiTarget);
      upstream.pathname = new URL(target.to).pathname;
      upstream.search = url.search;
      const forward = { ...req.headers, host: upstream.host };
      forward['x-forwarded-for'] = req.socket.remoteAddress ?? '127.0.0.1';
      // Netlify sets this one itself on prod; a client-sent copy would pick the API's rate-limit key.
      delete forward['x-nf-client-connection-ip'];
      if (req.headers.host) forward['x-forwarded-host'] = req.headers.host;
      const webShell = upstream.pathname.startsWith('/api/v1/web-shell/');
      if (webShell) forward.accept = 'application/vnd.ogm.web-shell-authorization';
      const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest;
      const proxied = send(upstream, { method: req.method, headers: forward }, (answer) => {
        // A web-shell 204 confirms access without loading HTML from Netlify.
        if (webShell && answer.statusCode >= 200 && answer.statusCode < 300) {
          answer.resume();
          const index = staticFile(root, '/index.html');
          if (answer.statusCode !== 204 || !index)
            return res.writeHead(502, { 'cache-control': 'no-store' }).end('preview: web shell unavailable\n');
          const headers = { 'content-type': TYPES['.html'], 'cache-control': 'no-store', vary: 'Cookie' };
          for (const name of ['cross-origin-opener-policy', 'cross-origin-embedder-policy']) {
            if (typeof answer.headers[name] === 'string') headers[name] = answer.headers[name];
          }
          res.writeHead(200, headers);
          if (req.method === 'HEAD') return res.end();
          return void createReadStream(index)
            .on('error', () => res.destroy())
            .pipe(res);
        }
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      proxied.on('error', () => {
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
        res.end('preview: API unavailable\n');
      });
      return void req.pipe(proxied);
    }
    const file =
      (target.path === url.pathname ? findRequestedFile() : staticFile(root, target.path)) ??
      (target.status === 404 ? staticFile(root, '/404.html') : undefined);
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('Not found\n');
    }
    const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' };
    for (const block of headerBlocks)
      if (matchRule(block.pattern, url.pathname) || block.pattern === url.pathname)
        Object.assign(headers, block.headers);
    if (url.pathname === '/ogm-build.json') headers['cache-control'] = 'no-store';
    // Validators let no-cache files (town bakes, sw.js) revalidate with a 304 instead of re-downloading (#2999 bandwidth).
    if (target.status === 200 && headers['cache-control'] !== 'no-store') {
      let stat;
      try {
        stat = statSync(file);
      } catch {
        return res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found\n');
      }
      headers.etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      headers['last-modified'] = stat.mtime.toUTCString();
      if (req.headers['if-none-match'] === headers.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
    }
    res.writeHead(target.status, headers);
    if (req.method === 'HEAD') return res.end();
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({
    options: { dir: { type: 'string' }, port: { type: 'string' }, api: { type: 'string' }, origin: { type: 'string' } },
  });
  if (!values.dir || !values.port || !values.api || !values.origin) {
    process.stderr.write('usage: preview-server.mjs --dir <staged build> --port <n> --api <url> --origin <url>\n');
    process.exit(64);
  }
  createPreviewServer({ dir: values.dir, api: values.api, origin: values.origin }).listen(
    Number(values.port),
    '127.0.0.1',
    () => process.stdout.write(`preview: ${values.origin} serves ${values.dir} on 127.0.0.1:${values.port}\n`),
  );
}
