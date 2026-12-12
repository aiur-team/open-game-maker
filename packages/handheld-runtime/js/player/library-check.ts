// The Player runs in QuickJS without Zod or the browser URL API.
const stableId = /^(?:[a-z][a-z0-9]*_)?[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const gameId = /^(?:[a-z]{1,3}_[0-9a-f-]{36}|g_[0-7][0-9A-HJKMNP-TV-Z]{25})$/;
const deviceId = /^dev_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const deviceToken = /^ogd1\.dev_[0-7][0-9A-HJKMNP-TV-Z]{25}\.[A-Za-z0-9_-]{43}$/;
const publicKey = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const claimToken = /^ogp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;

export const runtimeVersion = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,4})$/;
export const slugPattern = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const buildIdPattern = stableId;
export const sha256Pattern = /^[0-9a-f]{64}$/;
// Match the native unpacker and game loader.
export const pakManifestMaxBytes = 1024 * 1024;

export interface HttpUrl {
  origin: string;
  pathname: string;
  href: string;
}

export function parseHttpUrl(value: unknown, allowHttp: boolean): HttpUrl | null {
  if (typeof value !== 'string' || /[^!-~]|[\\#]/u.test(value)) return null;
  const match = /^(https?):\/\/([A-Za-z0-9.-]+|\[[A-Fa-f0-9:.]+\])(?::(\d{1,5}))?(\/[^?]*)?(\?.*)?$/.exec(value);
  if (!match) return null;
  const [, protocol, host, port, pathname = '/', query = ''] = match;
  if (protocol === 'http' && (!allowHttp || host !== '127.0.0.1')) return null;
  if (port && (!Number(port) || Number(port) > 65_535)) return null;
  const defaultPort = protocol === 'https' ? 443 : 80;
  const suffix = port && Number(port) !== defaultPort ? `:${Number(port)}` : '';
  const origin = `${protocol}://${host.toLowerCase()}${suffix}`;
  return { origin, pathname, href: origin + pathname + query };
}

function apiBase(value: unknown, allowHttp: boolean): string | null {
  const parsed = parseHttpUrl(value, allowHttp);
  if (!parsed || !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(parsed.pathname)) return null;
  if (parsed.href !== parsed.origin + parsed.pathname) return null;
  return parsed.href.replace(/\/$/, '');
}

export interface Artifact {
  url: string;
  sha256: string;
  sizeBytes: number;
}

export interface LibraryRuntime extends Artifact {
  version: string;
}

export interface LibraryGame extends Artifact {
  gameId: string;
  slug: string;
  title: string;
  kind: 'ogm' | 'rom';
  buildId: string;
  releaseId?: string;
  releaseSeq?: number;
  version?: string;
  minRuntime?: string;
}

export interface Library {
  v: 1;
  generatedAt: string;
  target: 'miyoo-mini';
  device: { deviceId: string; name: string };
  account: { displayName: string };
  runtime: LibraryRuntime | null;
  games: LibraryGame[];
  checkAfterSec: number;
}

type JsonObject = Record<string, unknown>;

export function jsonObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null;
}

export function isoTime(value: unknown): value is string {
  return typeof value === 'string' && timestamp.test(value) && Number.isFinite(Date.parse(value));
}

function text(value: unknown, maximum = Infinity): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum;
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function integer(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function artifact(value: JsonObject, path: string, allowHttp: boolean): boolean {
  return (
    matches(value.sha256, sha256Pattern) &&
    integer(value.sizeBytes, 1) &&
    parseHttpUrl(value.url, allowHttp)?.pathname === path
  );
}

function runtime(input: unknown, allowHttp: boolean): boolean {
  const value = jsonObject(input);
  return (
    value !== null &&
    matches(value.version, runtimeVersion) &&
    artifact(value, `/api/v1/devices/me/files/runtime/${value.version}`, allowHttp)
  );
}

function game(input: unknown, allowHttp: boolean): input is LibraryGame {
  const value = jsonObject(input);
  if (
    !value ||
    !matches(value.gameId, gameId) ||
    !matches(value.slug, slugPattern) ||
    !text(value.title, 80) ||
    (value.kind !== 'ogm' && value.kind !== 'rom') ||
    !matches(value.buildId, stableId) ||
    (value.minRuntime !== undefined && !matches(value.minRuntime, runtimeVersion))
  ) {
    return false;
  }
  if (
    (value.releaseId !== undefined || value.releaseSeq !== undefined || value.version !== undefined) &&
    (!matches(value.releaseId, stableId) || !integer(value.releaseSeq, 0) || !text(value.version, 32))
  ) {
    return false;
  }
  return artifact(value, `/api/v1/devices/me/files/games/${value.gameId}/${value.buildId}`, allowHttp);
}

export function checkLibrary(input: unknown, allowHttp = false): input is Library {
  const value = jsonObject(input);
  const device = jsonObject(value?.device);
  const account = jsonObject(value?.account);
  if (
    !value ||
    value.v !== 1 ||
    value.target !== 'miyoo-mini' ||
    !isoTime(value.generatedAt) ||
    !device ||
    !matches(device.deviceId, stableId) ||
    !text(device.name, 40) ||
    !account ||
    !text(account.displayName, 80) ||
    (value.runtime !== null && !runtime(value.runtime, allowHttp)) ||
    !Array.isArray(value.games) ||
    value.games.length > 200 ||
    !integer(value.checkAfterSec, 300, 604_800)
  ) {
    return false;
  }
  const slugs = new Set<string>();
  const ids = new Set<string>();
  for (const entry of value.games) {
    if (!game(entry, allowHttp) || slugs.has(entry.slug) || ids.has(entry.gameId)) return false;
    slugs.add(entry.slug);
    ids.add(entry.gameId);
  }
  return true;
}

export interface Credential {
  deviceToken: string;
  userId: string;
  displayName: string;
  apiBase: string;
}

export function parsePair(input: unknown, allowHttp = false): { claimToken: string; apiBase: string } | null {
  const pair = jsonObject(input);
  const base = apiBase(pair?.apiBase, allowHttp);
  if (
    !pair ||
    pair.v !== 1 ||
    !base ||
    !text(pair.claimToken, 128 * 1024) ||
    !claimToken.test(pair.claimToken) ||
    !isoTime(pair.expiresAt) ||
    !text(pair.account, 80)
  ) {
    return null;
  }
  return { claimToken: pair.claimToken, apiBase: base };
}

export function validIdentity(identity: { deviceId: string; publicKey: string }): boolean {
  return deviceId.test(identity.deviceId) && publicKey.test(identity.publicKey);
}

export function parseCredential(input: unknown, allowHttp = false): Credential | null {
  const value = jsonObject(input);
  const base = apiBase(value?.apiBase, allowHttp);
  if (!value || !base || !matches(value.deviceToken, deviceToken) || !text(value.userId) || !text(value.displayName)) {
    return null;
  }
  return { deviceToken: value.deviceToken, userId: value.userId, displayName: value.displayName, apiBase: base };
}

export function parseClaim(input: unknown, expectedDeviceId: string, allowHttp = false): Credential | null {
  const value = jsonObject(input);
  const credential = parseCredential(value, allowHttp);
  return value?.deviceId === expectedDeviceId && credential?.deviceToken.startsWith(`ogd1.${expectedDeviceId}.`)
    ? credential
    : null;
}

export function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
