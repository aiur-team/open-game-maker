import { dependencyLockPath } from '../overlay.js';
import { posix } from 'node:path';

import type { BoundaryReason, BoundaryRule } from '../types.js';
import { scanText } from './inventory-text.js';
import { isVerifiedPinFile } from '../vendored-pins.js';

const TEXT_EXTENSIONS = new Set(['json', 'ts', 'tsx', 'js', 'jsx', 'md', 'txt', 'env', 'toml', 'yaml', 'yml']);
const TOKEN_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/u,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/u,
  /\baiur_[A-Za-z0-9_-]{32,}/u,
  /\boga1\.agt_[0-9A-Z]{26}\.[A-Za-z0-9_-]{20,}/u,
  /\bwhsec_[A-Za-z0-9+/=]{20,}/u,
  /\bsk-[A-Za-z0-9]{20,}/u,
  /\bAKIA[0-9A-Z]{16}\b/u,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
];
const ENV_ASSIGNMENT = /(?:^|\s)(?:OGM|AIUR|GITHUB|NETLIFY)_[A-Z0-9_]+=(?:"([^"]*)"(?!\S)|'([^']*)'(?!\S)|(\S+))/gu;
const EXAMPLE_VALUE =
  /^(?:[A-Za-z0-9_-]{0,16}|\.\.\.|<(?:[A-Za-z][A-Za-z0-9 _.-]{0,31}|\.\.\.)>|\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\}))$/u;
const POSIX_PATH_VALUE = /^(?:~\/)?[A-Za-z0-9._/ -]+$/u;
const ENTROPY_TOKEN = /[A-Za-z0-9+/=_-]{32,}/gu;
const DIAGNOSTIC_ASSIGNMENT = /(?:OGM|AIUR|GITHUB|NETLIFY)_[A-Z0-9_]+\s*=/u;
// Asset IDs are names, not credentials. Only remove complete, delimited IDs;
// scan the rest of the line (and explicit token patterns) as usual.
const ASSET_ID =
  /(?<![A-Za-z0-9_:/@.-])t[12]:[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9/._-]*@[A-Za-z0-9._-]+(?![A-Za-z0-9_/@.-])/gu;
// Generated tier 3 IDs are paths without a version or required file extension.
// Scan each segment for secrets, as with other asset paths.
const GENERATED_ASSET_PATH =
  /(?<![A-Za-z0-9+_=:/@.-])t3:[A-Za-z0-9][A-Za-z0-9_-]*\/[a-z0-9][a-z0-9/._-]*(?![A-Za-z0-9+_=:/@.-])/gu;
// Generated credits link to commit-pinned upstream sources. Keep checking each URL segment and the query.
const GITHUB_SOURCE_URL =
  /\bhttps:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:blob|tree)\/[0-9a-f]{40}(?:\/[A-Za-z0-9._-]+)*(?![A-Za-z0-9+_=:/@.-])/gu;
// File paths (review media in a decision inventory) join many short names with `/` into one long token.
// Judge each segment on its own: a path ending in a file extension, or under assets-local/, is split apart.
const FILE_PATH =
  /(?<![A-Za-z0-9._+=/-])\/?(?:assets-local(?:\/[A-Za-z0-9._-]+)+|[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/[A-Za-z0-9._-]*\.[A-Za-z0-9]+)(?![A-Za-z0-9_+=/-]|\.[A-Za-z0-9_+=/-])/gu;

function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  let result = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    result -= probability * Math.log2(probability);
  }
  return result;
}

/** A credential in a known format, without the entropy rule's guesses. */
export const explicitSecret = (text: string): boolean => TOKEN_PATTERNS.some((pattern) => pattern.test(text));

/** The folder of a vendored pin is named after a commit, which for some commits reads as a random string. */
const PIN_FOLDER = /\bvendor\/(?:core|instance)\/[0-9a-f]{12}(?=\/)/gu;

/** Diagnostics need stricter redaction than source scanning's asset and data-URL exemptions. */
export function diagnosticHasSecret(text: string): boolean {
  ENTROPY_TOKEN.lastIndex = 0;
  return (
    DIAGNOSTIC_ASSIGNMENT.test(text) ||
    TOKEN_PATTERNS.some((pattern) => pattern.test(text)) ||
    [...text.replace(PIN_FOLDER, ' ').matchAll(ENTROPY_TOKEN)].some(({ 0: token }) => entropy(token) > 4.5)
  );
}

function knownHash(line: string, token: string, trusted: ReadonlySet<string> | undefined): boolean {
  if (/^[0-9a-f]{64}$/iu.test(token) && /["']?sha256["']?\s*[:=]/iu.test(line)) return true;
  if (!trusted) return false;
  const sri = /\bintegrity:\s*(sha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2})(?=[\s,}'"]|$)/u.exec(line)?.[1];
  if (sri !== token) return false;
  const [algorithm, digest] = sri.split('-');
  const expected = algorithm === 'sha1' ? 20 : algorithm === 'sha256' ? 32 : algorithm === 'sha384' ? 48 : 64;
  const decoded = Buffer.from(digest!, 'base64');
  return decoded.length === expected && decoded.toString('base64') === digest && trusted.has(token);
}

/** Game Maker's own record ids (`build_` + a ULID) are random by design; a README naming a build is not a secret. */
const OGM_ID = /^(?:build|rel|snap|j|job|g|u)_[0-9A-HJKMNP-TV-Z]{26}$/u;

function documentedPath(value: string): boolean {
  if (!value.includes('/') || !POSIX_PATH_VALUE.test(value)) return false;
  // An unmarked relative path can also be a single encoded token.
  if (!value.startsWith('/') && /^[A-Za-z0-9/]+$/u.test(value) && entropy(value) > 4.5) return false;
  const segments = value.replaceAll('/', ' ');
  return ![...segments.matchAll(ENTROPY_TOKEN)].some(({ 0: token }) => !OGM_ID.test(token) && entropy(token) > 4.5);
}

export function textFile(path: string): boolean {
  return (
    TEXT_EXTENSIONS.has(posix.extname(path).slice(1).toLocaleLowerCase()) || posix.basename(path).startsWith('.env')
  );
}

type Suspect = { index: number; what: 'token' | 'assignment' | 'random'; text: string };

/** The lines that hold a credential in a known format, a value for one of our settings, or a string random enough. */
export function suspectLines(text: string, integrities?: ReadonlySet<string>): Suspect[] {
  const suspects: Suspect[] = [];
  text.split(/\r?\n/u).forEach((line, index) => {
    let unsafeAssignment = false;
    let startsWithAssignment = false;
    const remainder = line
      .trimStart()
      .replace(
        ENV_ASSIGNMENT,
        (
          assignment: string,
          doubleQuoted: string | undefined,
          singleQuoted: string | undefined,
          bare: string | undefined,
          offset: number,
        ) => {
          startsWithAssignment ||= offset === 0;
          if (!startsWithAssignment) return assignment;
          const value = doubleQuoted ?? singleQuoted ?? bare ?? '';
          unsafeAssignment ||= !EXAMPLE_VALUE.test(value) && !documentedPath(value);
          return ' ';
        },
      );
    if (unsafeAssignment || TOKEN_PATTERNS.some((pattern) => pattern.test(line))) {
      suspects.push({ index, what: explicitSecret(line) ? 'token' : 'assignment', text: line });
      return;
    }
    if (line.includes('data:')) return;
    ENTROPY_TOKEN.lastIndex = 0;
    const entropyLine = remainder
      .replace(ASSET_ID, ' ')
      .replace(GENERATED_ASSET_PATH, (path) => path.replaceAll('/', ' '))
      .replace(GITHUB_SOURCE_URL, (url) => url.replaceAll('/', ' '))
      .replace(FILE_PATH, (path) => path.replaceAll('/', ' '));
    const random = [...entropyLine.matchAll(ENTROPY_TOKEN)].find(
      ({ 0: token }) => !knownHash(line, token, integrities) && !OGM_ID.test(token) && entropy(token) > 4.5,
    )?.[0];
    if (random !== undefined) suspects.push({ index, what: 'random', text: random });
  });
  return suspects;
}

export const secretRule: BoundaryRule = (input) => {
  const reasons: BoundaryReason[] = [];
  for (const file of input.files) {
    if (file.status === 'removed' || file.content === undefined || !textFile(file.path)) continue;
    // The core inventory is a list of archive hashes, and the host's own build supplied every byte of it.
    if (isVerifiedPinFile(input, file)) continue;
    const scoped = file.path === dependencyLockPath(input) && input.scopedRootLockfile === true;
    const suspects = suspectLines(scanText(input, file)!, scoped ? input.verifiedLockfileIntegrities : undefined);
    for (const { index, what } of suspects) {
      const kind = what === 'random' ? 'high-entropy' : 'token-like';
      reasons.push({ code: 'secret', path: file.path, detail: `${kind} string at line ${index + 1}` });
    }
  }
  return reasons;
};
