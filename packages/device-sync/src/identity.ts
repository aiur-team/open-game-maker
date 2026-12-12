import { b64uDecode, b64uEncode } from './bytes.js';
import { canonicalize } from './jcs.js';
import { devicePath, type DevicePlatform } from './platform.js';
import { nobleSigner, type Signer } from './sign.js';

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const deviceId = /^dev_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

type DeviceMetadata = {
  v: 1;
  deviceId: string;
  publicKey: string;
  createdAt: string;
  runtime: string;
  apiBase?: string;
  pairedUserId?: string;
  pairedName?: string;
};

export type DeviceIdentity = DeviceMetadata & { signer: Signer };

export function randomBytes(platform: DevicePlatform, count: number): Uint8Array {
  const bytes = platform.random(count);
  if (bytes.length !== count) throw new Error('Device random source returned an incomplete sample');
  return bytes;
}

export function localId(prefix: 'dev' | 'prf', time: Date, platform: DevicePlatform): string {
  const milliseconds = Math.max(0, time.getTime());
  if (!Number.isSafeInteger(milliseconds) || milliseconds >= 2 ** 48) throw new RangeError('Invalid ULID timestamp');
  let value = BigInt(milliseconds);
  for (const byte of randomBytes(platform, 10)) value = (value << 8n) | BigInt(byte);

  let id = '';
  for (let index = 0; index < 26; index += 1) {
    id = alphabet[Number(value & 31n)]! + id;
    value >>= 5n;
  }
  return `${prefix}_${id}`;
}

function signerFromKey(encoded: string): Signer {
  const seed = b64uDecode(encoded);
  if (seed.length !== 32) throw new Error('Invalid device signing seed');
  return nobleSigner(seed);
}

export function loadDeviceIdentity(platform: DevicePlatform): DeviceIdentity | null {
  const data = devicePath(platform.root, 'data');
  const text = platform.fs.readText(devicePath(data, 'device.json'));
  if (text === null) return null;
  const encoded = platform.fs.readText(devicePath(data, 'device.key'));
  if (encoded === null) throw new Error('Device identity is missing its signing seed');

  const signer = signerFromKey(encoded);
  const {
    v,
    deviceId: id,
    publicKey,
    createdAt,
    runtime,
    apiBase,
    pairedUserId,
    pairedName,
  } = JSON.parse(text) as Partial<DeviceMetadata>;
  if (
    v !== 1 ||
    typeof id !== 'string' ||
    !deviceId.test(id) ||
    publicKey !== b64uEncode(signer.publicKey) ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt)) ||
    typeof runtime !== 'string' ||
    runtime.length === 0 ||
    runtime.length > 60 ||
    (apiBase !== undefined && typeof apiBase !== 'string') ||
    (pairedUserId !== undefined && typeof pairedUserId !== 'string') ||
    (pairedName !== undefined && typeof pairedName !== 'string')
  ) {
    throw new Error('Invalid device identity');
  }
  return { v, deviceId: id, publicKey, createdAt, runtime, apiBase, pairedUserId, pairedName, signer };
}

export function saveDeviceIdentity(platform: DevicePlatform, identity: DeviceIdentity): void {
  const { v, deviceId, publicKey, createdAt, runtime, apiBase, pairedUserId, pairedName } = identity;
  const metadata = { v, deviceId, publicKey, createdAt, runtime, apiBase, pairedUserId, pairedName };
  platform.fs.writeAtomic(devicePath(platform.root, 'data', 'device.json'), canonicalize(metadata));
}

export function createDeviceIdentity(platform: DevicePlatform, runtime?: string): DeviceIdentity {
  const existing = loadDeviceIdentity(platform);
  const runtimeName = runtime ?? existing?.runtime ?? 'ogm-player';
  if (!runtimeName || runtimeName.length > 60) throw new TypeError('Invalid device runtime');
  if (existing) {
    if (existing.runtime === runtimeName) return existing;
    const updated = { ...existing, runtime: runtimeName };
    saveDeviceIdentity(platform, updated);
    return updated;
  }

  const data = devicePath(platform.root, 'data');
  const keyPath = devicePath(data, 'device.key');
  const entries = platform.fs.list(data);
  // A fresh Player can write its settings before it starts the device store.
  const hasDeviceData = entries.some(
    (entry) => entry !== 'device.key' && entry !== 'player-settings.json' && !entry.startsWith('.device-sync-'),
  );
  if (hasDeviceData) {
    throw new Error('Device data exists without its identity');
  }
  const time = platform.now();
  const id = localId('dev', time, platform);
  platform.fs.mkdirp(data);
  const existingKey = platform.fs.readText(keyPath);
  const key = existingKey ?? b64uEncode(randomBytes(platform, 32));
  const signer = signerFromKey(key);
  const identity: DeviceIdentity = {
    v: 1,
    deviceId: id,
    publicKey: b64uEncode(signer.publicKey),
    createdAt: time.toISOString(),
    runtime: runtimeName,
    signer,
  };
  if (existingKey === null) platform.fs.writeAtomic(keyPath, key);
  saveDeviceIdentity(platform, identity);
  return identity;
}
