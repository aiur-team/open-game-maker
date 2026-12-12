import {
  createDeviceIdentity,
  DeviceStore,
  syncOnce,
  type DevicePlatform,
  type DeviceProfile,
  type HttpFn,
} from '@gm/device-sync/device';

import { parseCredential, parseHttpUrl } from './library-check.js';
import { readPointer } from './library.js';
import { createNetClient } from './net.js';
import { createUpdater, type UpdatePlatform, type UpdateSettings } from './update.js';

type Options = Pick<UpdatePlatform, 'fs' | 'sys'> & {
  device: DevicePlatform;
  runRoot: string;
  settings: UpdateSettings;
  runtimeVersion?: string;
};

export type PlayerSyncResult = { status: 'synced'; count: number } | { status: 'unpaired' | 'offline' | 'failed' };

export function createPlayerServices({ fs, sys, device, runRoot, settings, runtimeVersion }: Options) {
  const run = runRoot.replace(/\/+$/, '');
  const root = device.root.replace(/\/+$/, '');
  const data = `${root}/data`;
  const net = createNetClient(fs, run);
  let store: DeviceStore | undefined;
  const openStore = () => (store ??= DeviceStore.open(device, undefined, runtimeVersion));
  const updater = createUpdater(
    {
      fs,
      sys,
      net,
      nowMs: () => device.now().getTime(),
      identity: async () => {
        const { deviceId, publicKey } = createDeviceIdentity(device, runtimeVersion);
        return { deviceId, publicKey };
      },
    },
    settings,
  );

  const allowHttp = sys.env('OGM_ALLOW_HTTP') === '1';
  const app = parseHttpUrl(readPointer(fs, `${root}/app-origin`, /^https?:\/\/[!-~]+$/u), allowHttp);
  const appOrigin = app && app.href === `${app.origin}/` ? app.origin : null;
  function readCredential() {
    const path = `${data}/credential.json`;
    try {
      const info = fs.stat(path);
      if (!info || info.isDir || info.size > 512 * 1024) return null;
      return parseCredential(JSON.parse(fs.readText(path) ?? 'null'), allowHttp);
    } catch {
      return null;
    }
  }

  function saveProfiles(profiles: DeviceProfile[]): void {
    device.fs.writeAtomic(`${data}/profiles.json`, JSON.stringify(profiles));
  }

  async function runSync(): Promise<PlayerSyncResult> {
    const credential = readCredential();
    if (!credential) return { status: 'unpaired' };

    try {
      if (!sys.net().up) return { status: 'offline' };
      const { apiBase, deviceToken } = credential;
      const origin = parseHttpUrl(apiBase, allowHttp)?.origin;
      if (!origin) return { status: 'failed' };

      // Manual sync can start before the updater has prepared the launcher's auth files.
      const directory = `${run}/net`;
      fs.mkdirp(directory);
      fs.writeAtomic(`${directory}/auth.hdr`, `Authorization: Bearer ${deviceToken}\n`);
      fs.writeAtomic(`${directory}/auth.origin`, `${origin}\n`);
      const bodyPath = `${directory}/sync-body.json`;
      const out = `${directory}/sync-response.json`;
      const options = { auth: true, apiBase };
      const http: HttpFn = async ({ method, url, body }) => {
        try {
          if (method === 'POST') fs.writeAtomic(bodyPath, body ?? '');
          const result = await (method === 'POST' ? net.post(url, bodyPath, out, options) : net.get(url, out, options));
          return { status: result.http, body: result.status === 'done' ? (fs.readText(out) ?? '') : '' };
        } finally {
          if (method === 'POST') fs.remove(bodyPath);
          fs.remove(out);
          fs.remove(`${out}.part`);
        }
      };
      const result = await syncOnce({ store: openStore(), http, apiBase, deviceToken });
      if (result.unpaired) {
        updater.invalidateCredential(deviceToken);
        return { status: 'unpaired' };
      }
      if (result.errors.length > 0 || result.conflicts > 0) return { status: 'failed' };
      return { status: 'synced', count: result.accepted };
    } catch {
      return { status: 'failed' };
    }
  }

  let syncing: Promise<PlayerSyncResult> | undefined;
  return {
    updater,
    poll: net.poll,
    credential: () => readCredential()?.displayName ?? null,
    saveClaimUrl: () => (appOrigin && readCredential() ? `${appOrigin}/connect/save-claim` : null),
    readSave: (...args: Parameters<DeviceStore['readSave']>) => openStore().readSave(...args),
    profiles: () => openStore().profiles(),
    addProfile: (name: string) => openStore().addProfile(name),
    renameProfile(id: string, name: string): void {
      const clean = name.trim();
      if (!clean || clean.length > 24) throw new TypeError('Device profile names must be 1–24 characters');
      const profiles = openStore().profiles();
      const profile = profiles.find((profile) => profile.profileId === id);
      if (!profile) throw new Error('The selected profile is missing');
      profile.name = clean;
      saveProfiles(profiles);
    },
    removeProfile(id: string): void {
      const profiles = openStore()
        .profiles()
        .filter((profile) => profile.profileId !== id);
      if (!profiles.length) throw new Error('The Player needs at least one profile');
      saveProfiles(profiles);
    },
    sync(): Promise<PlayerSyncResult> {
      return (syncing ??= runSync().finally(() => {
        syncing = undefined;
      }));
    },
  };
}

export type PlayerServices = ReturnType<typeof createPlayerServices>;
