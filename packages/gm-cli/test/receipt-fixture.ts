import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AssetProvenanceReceipt, AssetsLock } from '@ogm/contracts';

import { preparedLibrary, useOrc } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

/** Synthetic receipts and a game repo for `gm assets register --receipt` tests (#3214). */
export const sha = (text: string) => createHash('sha256').update(text).digest('hex');
export const TOKEN = 'art/ui/token.png';
export const TORCH_PIN = 'b296e3c8c0b10bc9f095e766fb8c9071b5468a17c909808707bef46f2e8210f6';
export const COLORMAP = 'Models/GLB format/Textures/colormap.png';
export const COLORMAP_PIN = 'bc492d755caf9e64924447f065681be0d5438a33cd0acddc72f3d00fd75893be';

export async function setup() {
  const cwd = tempDir();
  const root = preparedLibrary();
  await useOrc(cwd, root);
  const blobs = tempDir('gm-blobs-');
  const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobs };
  mkdirSync(join(cwd, 'art/ui'), { recursive: true });
  writeFileSync(join(cwd, TOKEN), 'token-bytes');
  return { cwd, env, blobs };
}

export function receipt(overrides: Partial<AssetProvenanceReceipt> = {}): AssetProvenanceReceipt {
  return {
    schema: 'ogm.asset-provenance/1',
    kind: 'generated',
    producer: { type: 'skill', name: 'gm-image-mock' },
    ai_generated: true,
    prompt: { status: 'recorded', ref: 'mock-receipt:token-0001' },
    output: { kind: 'ui', path: TOKEN, sha256: sha('token-bytes') },
    inputs: [],
    lineage: 'complete',
    ...overrides,
  };
}

export function writeReceipt(value: AssetProvenanceReceipt): string {
  const file = join(tempDir('gm-receipt-'), 'receipt.json');
  writeFileSync(file, JSON.stringify(value));
  return file;
}

export const lockText = (cwd: string) => readFileSync(join(cwd, 'assets.lock.json'), 'utf8');
export const entry = (cwd: string, id = 't3:g1/art/ui/token') =>
  (JSON.parse(lockText(cwd)) as AssetsLock).assets.find((asset) => asset.id === id);

export function register(cwd: string, env: Record<string, string>, file: string, ...extra: string[]) {
  return gm(['assets', 'register', TOKEN, '--receipt', file, '--game', 'g1', ...extra], { cwd, env });
}
