export type LinkSource = { value: string; request: AbortController };

/** A preload hint would fetch its file directly, past the transport. */
export function isDirectHint(rel: string, value: string): boolean {
  return /(?:^|\s)(?:modulepreload|preload|prefetch)(?:\s|$)/iu.test(rel) && !/^(?:blob|data):/iu.test(value);
}

/** Report a hint as loaded without fetching: its consumer loads the file through the transport. */
export function holdHint(
  link: HTMLLinkElement,
  value: string,
  sources: WeakMap<HTMLLinkElement, LinkSource>,
  alive: () => boolean,
): void {
  // Keep the address: a page may turn the hint into a stylesheet once it "loads".
  const hint = { value, request: new AbortController() };
  sources.set(link, hint);
  queueMicrotask(() => {
    if (alive() && sources.get(link) === hint) link.dispatchEvent(new Event('load'));
  });
}

/** Put back a prototype method, unless something else has replaced ours since. */
export function restoreMethod(
  proto: object,
  name: string,
  installed: unknown,
  previous: PropertyDescriptor | undefined,
): void {
  if (Reflect.get(proto, name) !== installed) return;
  if (previous) Object.defineProperty(proto, name, previous);
  else Reflect.deleteProperty(proto, name);
}
