// Finds files that look like they hold a key, so the purge never copies one around. A false alarm only keeps a folder.
import { readFileSync, statSync } from 'node:fs';

const NAME =
  /(^|\/)([^/]*\.env(\.(?!example$|sample$|template$)[^/]*)?|\.npmrc|\.netrc|\.pgpass|[^/]*\.(pem|key|p12|pfx|jks|keystore|kdbx)|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|auth\.json|[^/]*secret(\.[a-z]+)?)$/iu;
const TEXT =
  /-----BEGIN [A-Z ]*PRIVATE KEY|\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_\w{40}|\bsk-[A-Za-z0-9_-]{24}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[\w-]{12}|\bAIza[\w-]{35}|"cookies"\s*:\s*\[\s*\{|\bnf[pc]_[A-Za-z0-9]{30}|["']?\b(password|passwd|secret|api_?key|access_?token|auth_?token|client_?secret)\b["']?\s*[:=]\s*["'][^"'\s$<{]{16,}["']/iu;
const LIMIT = 256 << 20;

export const secretText = (text: string): boolean => TEXT.test(text);

/** Why a file must not be copied, or undefined. The reason never repeats what the file holds. */
export function secret(path: string, media: boolean): string | undefined {
  if (NAME.test(path)) return `${path} is named like a key`;
  if (media) return undefined;
  if (statSync(path).size > LIMIT) return `${path} is too large to check for keys`;
  return secretText(readFileSync(path, 'latin1')) ? `${path} may hold a key` : undefined;
}
