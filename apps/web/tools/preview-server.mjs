#!/usr/bin/env node
// Internal app preview (#1660): serve a build staged by `deploy.sh --stage <dir>` the way Netlify serves the deployed
// app (the same _redirects rules from redirects.mjs and the build's _headers), with /api, /auth and the web shell
// proxied to this host's API. Binds 127.0.0.1 only; `ogm-ingress.sh` puts a tailnet-only `tailscale serve` in front.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { extname, join, resolve, sep } from 'node:path';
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
  const root = resolve(dir);
  const rules = parseRedirects(renderRedirects(api, origin));
  const headerFile = join(root, '_headers');
  const headerBlocks = existsSync(headerFile) ? parseHeaders(readFileSync(headerFile, 'utf8')) : [];
  const fileFor = (path) => {
    let decoded;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return undefined; // a malformed escape is a 404, never a crash of the preview
    }
    const file = resolve(root, `.${decoded}`);
    if (file !== root && !file.startsWith(root + sep)) return undefined;
    const stat = statSync(file, { throwIfNoEntry: false });
    if (stat?.isFile()) return file;
    const index = join(file, 'index.html');
    return stat?.isDirectory() && existsSync(index) ? index : undefined;
  };

  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://preview.invalid');
    const target = resolveRequest(rules, url.pathname, (path) => fileFor(path) !== undefined && path !== '/');
    if (target.kind === 'redirect') {
      res.writeHead(target.status, { location: target.to });
      return res.end();
    }
    if (target.kind === 'proxy') {
      const upstream = new URL(target.to);
      upstream.search = url.search;
      const forward = { ...req.headers, host: upstream.host };
      forward['x-forwarded-for'] = req.socket.remoteAddress ?? '127.0.0.1';
      // Netlify sets this one itself on prod; a client-sent copy would pick the API's rate-limit key.
      delete forward['x-nf-client-connection-ip'];
      if (req.headers.host) forward['x-forwarded-host'] = req.headers.host;
      const send = upstream.protocol === 'https:' ? httpsRequest : httpRequest;
      const proxied = send(upstream, { method: req.method, headers: forward }, (answer) => {
        // The web shell checks access, then answers with the production app's index.html, whose hashed assets this
        // build does not have: an allowed page gets this build's own index.html instead.
        const index = fileFor('/index.html');
        if (upstream.pathname.startsWith('/api/v1/web-shell/') && answer.statusCode === 200 && index) {
          answer.resume();
          const headers = { 'content-type': TYPES['.html'], 'cache-control': 'no-store', vary: 'Cookie' };
          for (const name of ['cross-origin-opener-policy', 'cross-origin-embedder-policy']) {
            if (typeof answer.headers[name] === 'string') headers[name] = answer.headers[name];
          }
          res.writeHead(200, headers);
          return void createReadStream(index).pipe(res);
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
    const file = fileFor(target.path) ?? (target.status === 404 ? fileFor('/404.html') : undefined);
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('Not found\n');
    }
    const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' };
    for (const block of headerBlocks)
      if (matchRule(block.pattern, url.pathname) || block.pattern === url.pathname)
        Object.assign(headers, block.headers);
    res.writeHead(target.status, headers);
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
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
