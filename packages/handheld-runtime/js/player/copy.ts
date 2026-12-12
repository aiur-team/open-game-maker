import type { PlayerSyncResult } from './services.js';
import type { UpdateErrorCode } from './update.js';

const updateErrors: Partial<Record<UpdateErrorCode, string>> = {
  offline: 'No internet. Updates will download next time.',
  tls: "Can't connect securely. Check the device date.",
  auth: 'Pairing removed. Download For my devices again.',
  space: 'Free some space on the SD card to update.',
  battery: 'Plug in to update.',
};

export function updateError(code: UpdateErrorCode, fallback: string): string {
  return updateErrors[code] ?? fallback;
}

export function syncMessage(result: PlayerSyncResult): string {
  if (result.status === 'unpaired') return 'Pair to sync';
  if (result.status === 'offline') return 'Connect to Wi-Fi to sync';
  if (result.status === 'failed') return "Couldn't finish syncing. Try again.";
  if (!('count' in result) || result.count === 0) return 'Nothing new to sync';
  return `Synced ${result.count} ${result.count === 1 ? 'item' : 'items'}`;
}

export function wifiHelp(firmware: string): string {
  if (firmware === 'spruce') return 'Turn on Wi-Fi in spruce Settings → Network.';
  if (firmware === 'onion') return 'Turn on Wi-Fi in Onion Apps → Tweaks → Network.';
  if (firmware === 'allium') return 'Turn on Wi-Fi in Allium Settings → Wi-Fi.';
  return 'Turn on Wi-Fi in the system settings.';
}
