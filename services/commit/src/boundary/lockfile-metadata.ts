import { isDeepStrictEqual } from 'node:util';
import { isScalar, parse, parseDocument } from 'yaml';

const EMAIL = /(?<![A-Z0-9._%+@-])[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}\b/giu;
const PACKAGE = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)@(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)$/u;

type ObjectMap = Record<string, unknown>;
function object(value: unknown): ObjectMap | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as ObjectMap) : undefined;
}

async function boundedBody(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 1_000_000) throw new Error('registry response too large');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Verify new package digests and public contacts against the fixed npm registry; preserve unchanged base digests. */
export async function verifiedLockfileMetadata(
  baseText: string,
  headText: string,
  fetcher: typeof fetch = fetch,
  proven: (key: string, entry: unknown) => boolean = () => false,
): Promise<{
  integrities: Set<string>;
  emailMatches: Set<string>;
  complete: boolean;
  unavailable: boolean;
}> {
  const result = {
    integrities: new Set<string>(),
    emailMatches: new Set<string>(),
    complete: false,
    unavailable: false,
  };
  const verifiedDescriptions = new Map<string, { text: string; emails: Set<string> }>();
  try {
    const before = object(object(parse(baseText, { maxAliasCount: 0 }))?.packages);
    const after = object(object(parse(headText, { maxAliasCount: 0 }))?.packages);
    if (!before || !after) return result;
    const pending: Array<{
      key: string;
      name: string;
      version: string;
      integrity: string;
      deprecated: unknown;
      tarball?: string;
    }> = [];
    const required = new Set<string>();
    const requiredPackages = new Set<string>();
    const verifiedPackages = new Set<string>();
    for (const [key, raw] of Object.entries(after)) {
      const entry = object(raw);
      if (!entry) return result;
      const resolution = object(entry.resolution);
      const integrity = resolution?.integrity;
      const unchanged = proven(key, raw) || (key in before && isDeepStrictEqual(before[key], raw));
      if (!unchanged) requiredPackages.add(key);
      if (integrity === undefined && unchanged) continue;
      if (typeof integrity !== 'string') return result;
      required.add(integrity);
      if (unchanged) {
        result.integrities.add(integrity);
      }
      const hasEmail = typeof entry?.deprecated === 'string' && [...entry.deprecated.matchAll(EMAIL)].length > 0;
      if (unchanged && !hasEmail) continue;
      if (
        !unchanged &&
        (!resolution || Object.keys(resolution).some((field) => !['integrity', 'tarball'].includes(field)))
      )
        return result;
      const tarball = resolution?.tarball;
      if (tarball !== undefined && typeof tarball !== 'string') return result;
      if (tarball !== undefined) {
        try {
          const url = new URL(tarball);
          if (url.origin !== 'https://registry.npmjs.org' || url.username || url.password) return result;
        } catch {
          return result;
        }
      }
      const match = PACKAGE.exec(key);
      if (!unchanged && !match) return result;
      if (match)
        pending.push({
          key,
          name: match[1]!,
          version: match[2]!,
          integrity,
          deprecated: entry?.deprecated,
          ...(tarball === undefined ? {} : { tarball }),
        });
    }
    // Bound both concurrency and total work for an untrusted PR; unverified values remain subject to scanning.
    let cursor = 0;
    const deadline = AbortSignal.timeout(15_000);
    const verify = async () => {
      while (!deadline.aborted && cursor < Math.min(pending.length, 512)) {
        const item = pending[cursor++]!;
        try {
          const response = await fetcher(
            `https://registry.npmjs.org/${encodeURIComponent(item.name)}/${item.version}`,
            {
              redirect: 'error',
              signal: AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
            },
          );
          if (!response.ok) {
            if (response.status === 429 || response.status >= 500) result.unavailable = true;
            continue;
          }
          if (Number(response.headers.get('content-length') ?? 0) > 1_000_000) continue;
          const metadata = object(JSON.parse(await boundedBody(response)) as unknown);
          if (
            metadata?.name !== item.name ||
            metadata.version !== item.version ||
            object(metadata.dist)?.integrity !== item.integrity
          )
            continue;
          if (item.tarball !== undefined && object(metadata.dist)?.tarball !== item.tarball) continue;
          result.integrities.add(item.integrity);
          verifiedPackages.add(item.key);
          if (typeof item.deprecated === 'string' && metadata.deprecated === item.deprecated) {
            const emails = new Set([...item.deprecated.matchAll(EMAIL)].map((match) => match[0].toLowerCase()));
            verifiedDescriptions.set(`${item.name}@${item.version}`, { text: item.deprecated, emails });
          }
        } catch {
          result.unavailable = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, pending.length) }, verify));
    if (deadline.aborted && cursor < pending.length) result.unavailable = true;
    const document = parseDocument(headText);
    if (document.errors.length) return result;
    const ranges: Array<{ start: number; end: number; emails: Set<string> }> = [];
    for (const [key, verified] of verifiedDescriptions) {
      const node = document.getIn(['packages', key, 'deprecated'], true);
      if (isScalar(node) && node.value === verified.text && node.range) {
        ranges.push({ start: node.range[0], end: node.range[1], emails: verified.emails });
      }
    }
    let offset = 0;
    headText.split('\n').forEach((line, index) => {
      for (const match of line.matchAll(EMAIL)) {
        const position = offset + match.index;
        const email = match[0].toLowerCase();
        if (
          ranges.some(
            (range) => position >= range.start && position + match[0].length <= range.end && range.emails.has(email),
          )
        ) {
          result.emailMatches.add(`${index + 1}:${match.index}:${email}`);
        }
      }
      offset += line.length + 1;
    });
    result.complete =
      [...required].every((integrity) => result.integrities.has(integrity)) &&
      [...requiredPackages].every((key) => verifiedPackages.has(key));
  } catch {
    // An invalid lockfile never grants an exemption.
  }
  return result;
}
