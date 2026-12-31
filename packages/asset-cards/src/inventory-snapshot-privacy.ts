const PRIVATE_VALUE =
  /\/(?:home|Users|root)\/|^(?:\/|~\/|\\|[a-z]:[\\/])|\bfile:\/|:\/\/(?:[^\s?#]*\?|[^\s#]*#\S*=|[^\s/?#]*@)|gh[pousr]_|github_pat_|aiur_|oga1\.agt_|whsec_|\bsk-[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|PRIVATE KEY|\b(?:licen[sc]e|serial|activation)[ -_]*(?:key|serial|number|code)\s*[:=#]\s*[A-Za-z0-9-]{6,}/iu;
const DOWNLOAD_URL = /https?:\/\/\S*(?:download|\.(?:zip|tar|tgz|gz|7z|rar|dmg|iso)(?:$|[?#\s]))/iu;
const BARE_DIGEST = /^\s*[0-9a-f]{64}\s*$/iu;
const EMBEDDED_PATH = /(?:^|[\s("'=])(?:\/(?!\/)[^\s/][^\s]*|~\/[^\s]+|[a-z]:[\\/][^\s]+)/iu;
const SERIAL_LABEL = /\bserial(?:[ -_]*(?:number|code|key))?\s*[:=#]\s*[a-z0-9-]{6,}/iu;

/** Shared guard for source-rights metadata before it is copied into a game repository. */
export function inventoryHasPrivateData(value: unknown): boolean {
  const seen = new WeakSet<object>();
  const pending: unknown[] = [value];
  while (pending.length) {
    const item = pending.pop();
    if (
      typeof item === 'string' &&
      (PRIVATE_VALUE.test(item) ||
        DOWNLOAD_URL.test(item) ||
        BARE_DIGEST.test(item) ||
        EMBEDDED_PATH.test(item) ||
        SERIAL_LABEL.test(item))
    )
      return true;
    if (item && typeof item === 'object' && !seen.has(item)) {
      seen.add(item);
      for (const value of Object.values(item)) pending.push(value);
    }
  }
  return false;
}
