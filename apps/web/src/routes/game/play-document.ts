/** A new document is required to change cross-origin isolation. */
export function replacePlayDocument(url: URL): void {
  window.location.replace(url.href);
}
