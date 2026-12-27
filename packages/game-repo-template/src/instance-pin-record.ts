import { isInstancePackageName } from '@ogm/core-release';

export { isCorePackageName } from '@ogm/core-release';
import type { PinKind } from './host-pin-record.js';

/** The instance's own shared packages that a game vendors, relative to the folder that holds its package.json. */
export const INSTANCE_PIN: PinKind = { name: 'instance', path: 'vendor/instance.json', folder: 'vendor/instance' };

export type InstancePinPackage = {
  version: string;
  file: string;
  integrity: string;
  bytes: number;
  /** SHA-256 of the packed files without the commit and the README, so equal values mean the code did not change. */
  content: string;
};
export type InstancePinFile = { v: 1; instance: { sha: string; packages: Record<string, InstancePinPackage> } };

/** Reads a game's pin file. It only selects what the host builds or compares; it is never evidence. */
export function readInstancePin(text: string): InstancePinFile['instance'] {
  let pin: InstancePinFile | null = null;
  try {
    pin = JSON.parse(text) as InstancePinFile | null;
  } catch {
    // Reported below with every other wrong shape.
  }
  const { sha, packages } = pin?.instance ?? {};
  if (
    pin?.v !== 1 ||
    typeof sha !== 'string' ||
    !/^[0-9a-f]{40}$/u.test(sha) ||
    typeof packages !== 'object' ||
    packages === null ||
    Object.keys(packages).length === 0 ||
    !Object.entries(packages).every(
      ([name, entry]) => isInstancePackageName(name) && typeof entry?.content === 'string',
    )
  )
    throw new Error(`${INSTANCE_PIN.path} is not an instance pin`);
  return { sha, packages };
}
