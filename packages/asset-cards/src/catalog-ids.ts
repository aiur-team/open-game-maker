import { ATLAS_PACK, ATLAS_VERSION } from './atlas.js';

const ATLAS_PREFIX = `t1:${ATLAS_PACK}/sprites/`;

export function atlasRow(id: string): number | undefined {
  if (!id.startsWith(ATLAS_PREFIX) || !id.endsWith(`@${ATLAS_VERSION}`)) return;
  const value = id.slice(ATLAS_PREFIX.length, -`@${ATLAS_VERSION}`.length);
  if (!/^\d+$/.test(value)) return;
  const number = Number(value);
  return Number.isSafeInteger(number) && String(number) === value ? number : undefined;
}

export function compareIds(a: string, b: string): number {
  const left = atlasRow(a);
  const right = atlasRow(b);
  return left !== undefined && right !== undefined ? left - right : a.localeCompare(b);
}
