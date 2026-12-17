#!/usr/bin/env node
// Fail a deploy payload whose index.html names a same-origin src, href or srcset URL that the payload does not hold as
// a file: Netlify and the preview answer such a URL with the SPA's index.html (text/html, no-store), so the asset is
// silently missing (#3306: the title poster after the bake moved to /town-bake/<hash>/).
import { readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { pathToFileURL, URL } from 'node:url';

import { parseRedirects, resolveRequest } from './preview-server.mjs';

const PAGES = ['index.html', '_threaded/index.html'];

/** Same-origin paths in src, href and srcset attributes; external, protocol-relative and data: URLs are skipped. */
export function indexReferences(html) {
  const urls = [];
  for (const [, name, value] of html.matchAll(/\s(src|href|srcset)\s*=\s*["']([^"']*)["']/giu)) {
    const decoded = value.replaceAll('&amp;', '&');
    const parts =
      name.toLowerCase() === 'srcset' ? decoded.split(',').map((part) => part.trim().split(/\s+/u)[0]) : [decoded];
    for (const url of parts) {
      if (!url || url.startsWith('//') || /^[a-z][a-z\d+.-]*:/iu.test(url) || url.startsWith('#')) continue;
      urls.push(url);
    }
  }
  return urls;
}

/** Problems with the payload's index pages: one line per reference that would not be served as its own file. */
export function checkIndexRefs(payload) {
  const root = resolve(payload);
  let rules = [];
  try {
    rules = parseRedirects(readFileSync(join(root, '_redirects'), 'utf8'));
  } catch {
    // No _redirects: nothing shadows a file.
  }
  const fileAt = (path) => {
    let file;
    try {
      file = resolve(root, `.${decodeURIComponent(path)}`);
    } catch {
      return undefined; /* a malformed %-escape names no file */
    }
    if (!file.startsWith(root + sep)) return undefined;
    return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
  };
  const problems = [];
  for (const page of PAGES) {
    let html;
    try {
      html = readFileSync(join(root, page), 'utf8');
    } catch {
      problems.push(`${page}: missing`);
      continue;
    }
    for (const url of indexReferences(html)) {
      const path = new URL(url, `http://payload.invalid/${page}`).pathname;
      const file = fileAt(path);
      const target = resolveRequest(rules, path, (p) => fileAt(p) !== undefined);
      if (!file) problems.push(`${page}: ${url} is not in the payload (the SPA fallback would serve it)`);
      else if (target.kind !== 'file' || target.path !== path || target.status !== 200)
        problems.push(`${page}: ${url} is rewritten by _redirects`);
      else if (extname(file) === '.html') problems.push(`${page}: ${url} is an HTML page, not an asset`);
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const payload = process.argv[2];
  if (!payload) {
    process.stderr.write('usage: check-index-refs.mjs <payload dir>\n');
    process.exit(2);
  }
  const problems = checkIndexRefs(payload);
  for (const line of problems) process.stderr.write(`index refs: ${line}\n`);
  process.exit(problems.length ? 1 : 0);
}
