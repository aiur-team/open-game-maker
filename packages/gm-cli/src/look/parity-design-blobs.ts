import { readFileSync } from 'node:fs';

/** Claude Design boards load their images from the absolute `/_blob/` path, kept in the canvas's `_blob` folder. */
export function designPath(path: string): string {
  return path.startsWith('/_blob/') ? `/docs/design/ux-canvas${path}` : path;
}

/** Blobs have no extension; browsers sniff raster images but render SVG only when it is declared. */
export function blobType(file: string): string {
  const head = readFileSync(file).subarray(0, 256).toString('utf8').trimStart();
  return /^(?:<\?xml[^>]*>\s*)?<svg\b/u.test(head) ? 'image/svg+xml' : 'application/octet-stream';
}

/** Responses that are not design assets: the local-font redirect, and a dc template's src (`{{c.img}}`) that the
 * parser fetches before support.js renders the template away. */
export function ignoredDesignResponse(resource: URL, status: number, page: string, fontStylesheet?: string): boolean {
  /* A picture the page made from its own bytes: they were verified with the page. */
  if (resource.protocol === 'blob:') return true;
  // Match the raw path: a malformed escape elsewhere in it must still reach the resource error, not throw here.
  if (resource.origin === new URL(page).origin) return /\{\{|%7B%7B/i.test(resource.pathname);
  return (
    Boolean(fontStylesheet) &&
    resource.origin === 'https://fonts.googleapis.com' &&
    resource.pathname === '/css2' &&
    status === 302
  );
}
