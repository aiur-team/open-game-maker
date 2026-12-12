import type { PairClaimRequest, PairClaimResponse, PairJson } from '@ogm/contracts/devices';

import { utf8Encode } from './bytes.js';
import { sha256B64u } from './hash.js';
import { deviceEndpoint } from './http.js';
import { createDeviceIdentity, saveDeviceIdentity, type DeviceIdentity } from './identity.js';
import { canonicalize } from './jcs.js';
import { devicePath, type DevicePlatform, type HttpFn } from './platform.js';

type Rejection = 'claim_token_invalid' | 'claim_token_used' | 'claim_token_expired' | 'invalid_public_key';
type PairOptions = Partial<Pick<PairClaimRequest, 'name' | 'kind' | 'runtime'>>;
export type PairResult =
  | { status: 'paired'; credential: PairClaimResponse }
  | { status: 'unpaired' | 'retry' }
  | { status: 'rejected'; reason: Rejection };

const rejections = new Map<number, Rejection>([
  [401, 'claim_token_invalid'],
  [409, 'claim_token_used'],
  [410, 'claim_token_expired'],
  [422, 'invalid_public_key'],
]);
const inFlight = new WeakMap<DevicePlatform, Promise<PairResult>>();

function credentialFrom(value: unknown, expectedDevice: string): PairClaimResponse {
  const { deviceToken, deviceId, userId, displayName, apiBase } = value as Partial<PairClaimResponse>;
  if (
    deviceId !== expectedDevice ||
    typeof deviceToken !== 'string' ||
    !deviceToken.startsWith(`ogd1.${deviceId}.`) ||
    !/^[A-Za-z0-9_-]{43}$/.test(deviceToken.slice(`ogd1.${deviceId}.`.length)) ||
    typeof userId !== 'string' ||
    !userId ||
    typeof displayName !== 'string' ||
    !displayName ||
    typeof apiBase !== 'string'
  )
    throw new Error('Invalid device credential response');
  deviceEndpoint(apiBase, '/devices/me/state');
  return { deviceToken, deviceId, userId, displayName, apiBase };
}

function isoTime(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  const leap = year! % 4 === 0 && (year! % 100 !== 0 || year! % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day! > 0 && day! <= (days[month! - 1] ?? 0);
}

function pairingFrom(text: string): PairJson {
  const pair = JSON.parse(text) as PairJson | null;
  if (
    pair?.v !== 1 ||
    Object.keys(pair).length !== 5 ||
    typeof pair.claimToken !== 'string' ||
    pair.claimToken.length > 128 * 1024 ||
    !/^ogp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(pair.claimToken) ||
    !isoTime(pair.expiresAt) ||
    typeof pair.account !== 'string' ||
    !pair.account.length ||
    pair.account.length > 80
  )
    throw new Error('Invalid pairing file');
  return pair;
}

function discardConsumedClaim(platform: DevicePlatform, path: string, fingerprint: unknown): void {
  if (typeof fingerprint !== 'string') return;
  const current = platform.fs.readText(path);
  if (current !== null && sha256B64u(utf8Encode(current)) === fingerprint) platform.fs.remove(path);
}

function updatePairingMetadata(
  platform: DevicePlatform,
  identity: DeviceIdentity,
  credential: PairClaimResponse,
): void {
  if (
    identity.apiBase === credential.apiBase &&
    identity.pairedUserId === credential.userId &&
    identity.pairedName === credential.displayName
  )
    return;
  saveDeviceIdentity(platform, {
    ...identity,
    apiBase: credential.apiBase,
    pairedUserId: credential.userId,
    pairedName: credential.displayName,
  });
}

async function run(platform: DevicePlatform, http: HttpFn, options: PairOptions): Promise<PairResult> {
  const { fs, root } = platform;
  const pairPath = devicePath(root, 'pair.json');
  const credentialPath = devicePath(root, 'data', 'credential.json');
  const stored = fs.readText(credentialPath);
  if (stored !== null) {
    const identity = createDeviceIdentity(platform, options.runtime);
    const parsed = JSON.parse(stored) as { pendingClaim?: unknown };
    const credential = credentialFrom(parsed, identity.deviceId);
    updatePairingMetadata(platform, identity, credential);
    discardConsumedClaim(platform, pairPath, parsed.pendingClaim);
    return { status: 'paired', credential };
  }
  const pending = fs.readText(pairPath);
  if (pending === null) return { status: 'unpaired' };

  const reject = (reason: Rejection): PairResult => {
    if (fs.readText(pairPath) === pending) fs.rename(pairPath, devicePath(root, 'pair.rejected.json'));
    return { status: 'rejected', reason };
  };
  let pair: PairJson;
  let url: string;
  try {
    pair = pairingFrom(pending);
    url = deviceEndpoint(pair.apiBase, '/devices/pair/claim');
  } catch {
    return reject('claim_token_invalid');
  }

  const identity = createDeviceIdentity(platform, options.runtime);
  const request: PairClaimRequest = {
    claimToken: pair.claimToken,
    deviceId: identity.deviceId,
    publicKey: identity.publicKey,
    name: options.name ?? 'Miyoo Mini Flip',
    kind: options.kind ?? 'miyoo',
    runtime: identity.runtime,
  };
  let response: Awaited<ReturnType<HttpFn>>;
  try {
    response = await http({
      method: 'POST',
      url,
      headers: { 'Content-Type': 'application/json' },
      body: canonicalize(request),
    });
  } catch {
    return { status: 'retry' };
  }
  const rejection = rejections.get(response.status);
  if (rejection) return reject(rejection);
  if (response.status !== 200) return { status: 'retry' };

  let credential: PairClaimResponse;
  try {
    credential = credentialFrom(JSON.parse(response.body) as unknown, identity.deviceId);
  } catch {
    return { status: 'retry' };
  }
  const pendingClaim = sha256B64u(utf8Encode(pending));
  fs.writeAtomic(credentialPath, canonicalize({ ...credential, pendingClaim }));
  updatePairingMetadata(platform, identity, credential);
  discardConsumedClaim(platform, pairPath, pendingClaim);
  return { status: 'paired', credential };
}

export function claimPairing(platform: DevicePlatform, http: HttpFn, options: PairOptions = {}): Promise<PairResult> {
  const active = inFlight.get(platform);
  if (active) return active;
  const operation = run(platform, http, options).finally(() => {
    inFlight.delete(platform);
  });
  inFlight.set(platform, operation);
  return operation;
}
