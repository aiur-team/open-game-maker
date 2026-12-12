import { canonicalize } from './jcs.js';
import { localId } from './identity.js';
import { devicePath, type DevicePlatform } from './platform.js';

export type DeviceProfile = { profileId: string; name: string; color: string; createdAt: string };
const profileId = /^prf_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

function isProfile(value: unknown): value is DeviceProfile {
  if (!value || typeof value !== 'object') return false;
  const { profileId: id, name, color, createdAt } = value as Partial<DeviceProfile>;
  return (
    typeof id === 'string' &&
    profileId.test(id) &&
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 24 &&
    typeof color === 'string' &&
    typeof createdAt === 'string' &&
    Number.isFinite(Date.parse(createdAt))
  );
}

export function loadProfiles(platform: DevicePlatform): DeviceProfile[] {
  const path = devicePath(platform.root, 'data', 'profiles.json');
  const stored = platform.fs.readText(path);
  if (stored === null) return [addProfile(platform, 'Player 1')];
  const profiles: unknown = JSON.parse(stored);
  if (!Array.isArray(profiles) || !profiles.length || !profiles.every(isProfile))
    throw new Error('Invalid device profiles');
  return profiles;
}

export function addProfile(platform: DevicePlatform, name: string, color = '#4ea1ff'): DeviceProfile {
  const clean = name.trim();
  if (!clean || clean.length > 24) throw new TypeError('Device profile names must be 1–24 characters');
  const data = devicePath(platform.root, 'data');
  const path = devicePath(data, 'profiles.json');
  const profiles = platform.fs.readText(path) === null ? [] : loadProfiles(platform);
  const time = platform.now();
  const id = localId('prf', time, platform);
  if (profiles.some((profile) => profile.profileId === id)) throw new Error('Duplicate device profile id');

  const profile = { profileId: id, name: clean, color, createdAt: time.toISOString() };
  platform.fs.mkdirp(data);
  platform.fs.writeAtomic(path, canonicalize([...profiles, profile]));
  return profile;
}
