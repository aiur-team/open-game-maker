import { dependencyLockPath } from '../overlay.js';
import { gameSourcePath } from '@ogm/contracts';

import { fileGranted, missingGrant } from '../file-grants.js';
import type { BoundaryReason, BoundaryRule } from '../types.js';
import { isAssetFilename } from './asset-filenames.js';
import { scanText } from './inventory-text.js';

// A real address shape: the local part starts with a letter or digit and is not glued to a run of punctuation, each
// domain label starts and ends with a letter or digit, and the TLD is not followed by more address characters.
// Pixel-art palette rows such as "....j@j.jjjj@@@@" must not match (core #1763).
const EMAIL =
  /(?<![A-Z0-9._%+@-])[A-Z0-9][A-Z0-9._%+-]*@[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)*\.[A-Z]{2,}(?![A-Z0-9@_%+-]|\.[A-Z0-9])/iu;
const EMAILS = new RegExp(EMAIL.source, 'giu');
// Domains reserved for tests and documentation (RFC 2606, RFC 6761) and names below them; no mailbox can exist there.
const RESERVED_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org)|example|invalid|test)$/u;
// EMAIL reads ASCII domains only, so a match can end inside a longer name (example.com.é.org): refuse when it may go on.
const DOMAIN_MAY_CONTINUE = /^\.*(?:-|_|\P{ASCII})/u;
const PHONE = /(?:\+\d{1,3}[\s.-])?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{4}\b/u;
const ID_TOKEN = /[A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)+/gu;
const DOTTED_HEX_TOKEN = /\b(?=[a-z0-9_]*[a-z_])[a-z0-9_]+(?:[.-][a-z0-9_]+)+\b/giu;
const LONG_DOTTED_ID = /\b\d{5,}(?:[.-][a-z0-9_]+)*[.-][a-z_][a-z0-9_]*\b/giu;
const MIXED_NUMERIC_TOKEN = /(?<![\w.-])\d+(?:[.-]\d+)+(?![\w-]|\.\d)/gu;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const STREET =
  /\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:street|st|road|rd|avenue|ave|boulevard|blvd|lane|ln|drive|dr|court|ct)\b/iu;
const TECHNICAL_PROFILE_PREFIX = String.raw`\b(?:browser|performance|colou?r)\s+`;
const TECHNICAL_PROFILE_TERM = new RegExp(`^${TECHNICAL_PROFILE_PREFIX}profiles?$`, 'iu');
const GENERIC_PROFILE_TERM = /^profiles?$/iu;
const SHELL_DIMENSION_LOOP = /^\s*for\s+(?:width|height)\s+in\s+(?:\d{1,4}\s+){3,}\d{1,4}\s*;\s*do\b/u;

// Public contacts in unmodified upstream license notices: Butano at e0a8cfcc7bf86b96e323feb73591f97bdf030610 and the
// LÖVE 11.5 license, which also prints the street address of a free software foundation.
const PUBLIC_LICENSE_HASHES = new Map([
  ['butano/butano.txt', '778e09f3efa10c25037a5cd3e50db24a0f795239dce439266d0234cedf9225d9'],
  ['butano/gbt-player.txt', '3706132fade367731aac3e2cf195bfc5bffcb1ef07a8599f717bbf561bad45d6'],
  ['butano/maxmod.txt', 'a8f8531fd1bb1bf300e8be6934989b953355ce869641898ec7589552f5d3c17a'],
  ['butano/ugba.txt', '0f73dc158b31e268e6bb3024547ec50a072dbf7a2c30fbf5cc96187ab3e42e4b'],
  ['love-11.5.txt', 'fd5525d32560955b8e09541de6ddcda9d8bf9e191d2143ead1866c10b4627e95'],
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function hasPhone(line: string): boolean {
  const withoutIds = line
    .replace(DOTTED_HEX_TOKEN, ' ')
    .replace(LONG_DOTTED_ID, ' ')
    .replace(ID_TOKEN, (token) => (/[a-z_]/iu.test(token) || UUID.test(token) ? ' ' : token))
    .replace(MIXED_NUMERIC_TOKEN, (token) => (token.includes('-') && token.includes('.') ? ' ' : token));
  return PHONE.test(withoutIds);
}

function isReservedAddress(address: string, following: string): boolean {
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  return RESERVED_DOMAIN.test(domain) && !DOMAIN_MAY_CONTINUE.test(following);
}

const isUpstreamLicense = (path: string, prefixes: readonly string[], sha256: string | undefined) =>
  prefixes.some((prefix) => path.startsWith(prefix) && PUBLIC_LICENSE_HASHES.get(path.slice(prefix.length)) === sha256);

/** Whether a file of a game that owns its repository holds what only a `street-address` grant lets past this rule. */
export const holdsStreetAddress = (file: { path: string; sha256: string; text: string }): boolean =>
  !isUpstreamLicense(file.path, ['public/licenses/'], file.sha256) &&
  file.text.split(/\r?\n/u).some((line) => STREET.test(line));

export const piiRule: BoundaryRule = (input) => {
  const reasons: BoundaryReason[] = [];
  const licensePrefixes = [input.gamePath ?? '', ...(input.ogmDir ? [input.ogmDir] : [])].map((root) =>
    gameSourcePath(root, 'public/licenses/'),
  );
  const profilePatterns = input.profileNames
    .map((term) => term.trim())
    .filter((term) => term.length > 1 && !TECHNICAL_PROFILE_TERM.test(term))
    .map((term) => {
      // Exempt only the technical occurrence so a personal term on the same line still matches.
      const prefix = GENERIC_PROFILE_TERM.test(term) ? `(?<!${TECHNICAL_PROFILE_PREFIX})` : '';
      return new RegExp(`${prefix}\\b${escapeRegex(term)}\\b`, 'iu');
    });

  for (const file of input.files) {
    if (file.status === 'removed' || file.content === undefined || file.binary) continue;
    const upstreamLicense = isUpstreamLicense(file.path, licensePrefixes, file.sha256);
    const publicStreets = upstreamLicense || fileGranted(input, 'street-address', file);
    scanText(input, file)!
      .split(/\r?\n/u)
      .forEach((line, index) => {
        const publicEmails =
          file.path === dependencyLockPath(input) && input.scopedRootLockfile
            ? input.publicLockfileEmailMatches
            : undefined;
        const privateEmail =
          !upstreamLicense &&
          [...line.matchAll(EMAILS)].some((match) => {
            const isMailto = line.slice(Math.max(0, match.index - 7), match.index).toLowerCase() === 'mailto:';
            return (
              (isMailto || !isAssetFilename(match[0])) &&
              !isReservedAddress(match[0], line.slice(match.index + match[0].length)) &&
              !publicEmails?.has(`${index + 1}:${match.index}:${match[0].toLowerCase()}`)
            );
          });
        const classes = [
          ...(profilePatterns.some((pattern) => pattern.test(line)) ? ['profile term'] : []),
          ...(privateEmail ? ['email address'] : []),
          ...(hasPhone(file.path.endsWith('.sh') ? line.replace(SHELL_DIMENSION_LOOP, '') : line)
            ? ['phone number']
            : []),
          ...(!publicStreets && STREET.test(line) ? ['street address'] : []),
        ];
        for (const classification of classes) {
          reasons.push({
            code: 'pii',
            path: file.path,
            detail: `personal information (${classification}) at line ${index + 1}${
              classification === 'street address' ? missingGrant(input, 'street-address') : ''
            }`,
          });
        }
      });
  }
  return reasons;
};
