import { isDeepStrictEqual } from 'node:util';
import { isMap, isScalar, parseDocument, stringify } from 'yaml';
import { scopedLockfile } from '@ogm/commit/local-boundary';
import type { GitHubRequest } from './qa-new-game-folder-github.js';
import { object } from './qa-new-game-pull-candidates.js';

const LOCKFILE = 'pnpm-lock.yaml';

function lockDocument(text: string) {
  if (Buffer.byteLength(text) > 2_000_000) throw new Error('QA lockfile exceeds the safety limit');
  const document = parseDocument(text);
  if (document.errors.length || document.warnings.length) throw new Error('invalid QA lockfile');
  const value = object(document.toJS({ maxAliasCount: 0 }));
  if (value.lockfileVersion !== '9.0') throw new Error('unsupported QA lockfile version');
  object(value.importers);
  return { document, value };
}

/** Delete only the exact game's importer, retaining other importers and shared resolutions byte-for-byte. */
export function removeQaLockImporter(text: string, folder: string): string | null {
  if (!/^games\/[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(folder)) throw new Error('invalid QA game folder');
  const { document, value } = lockDocument(text);
  if (!Object.hasOwn(object(value.importers), folder)) return null;
  const importers = document.get('importers', true);
  if (!isMap(importers) || importers.flow) throw new Error('invalid QA lockfile importer map');
  const match = importers.items.find((item) => isScalar(item.key) && item.key.value === folder);
  if (!match) throw new Error('QA game importer is ambiguous');
  if (!isScalar(match.key) || !match.key.range || !isMap(match.value) || !match.value.range)
    throw new Error('invalid QA game importer');
  const start = text.lastIndexOf('\n', match.key.range[0] - 1) + 1;
  const end = match.value.range[2];
  const nextText = text.slice(0, start) + text.slice(end);
  delete object(value.importers)[folder];
  if (!isDeepStrictEqual(lockDocument(nextText).value, value))
    throw new Error('QA importer removal changes shared lockfile data');
  return nextText;
}

export async function qaBlobText(root: string, sha: string, request: GitHubRequest): Promise<string> {
  if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Error('invalid QA blob SHA');
  const blob = object(await request('GET', `${root}/git/blobs/${sha}`));
  if (typeof blob.content !== 'string' || blob.encoding !== 'base64' || blob.content.length > 3_000_000)
    throw new Error('invalid QA lockfile blob');
  return Buffer.from(blob.content, 'base64').toString('utf8');
}

async function fileAt(root: string, path: string, sha: string, request: GitHubRequest): Promise<string> {
  if (!/^[a-f0-9]{40}$/u.test(sha)) throw new Error('invalid QA commit SHA');
  const file = object(await request('GET', `${root}/contents/${path}?ref=${sha}`));
  if (file.type !== 'file' || typeof file.sha !== 'string') throw new Error('invalid QA file');
  return qaBlobText(root, file.sha, request);
}

async function previousLock(root: string, sha: string, request: GitHubRequest) {
  const commit = object(await request('GET', `${root}/git/commits/${sha}`));
  if (!Array.isArray(commit.parents) || commit.parents.length !== 1)
    throw new Error('QA lockfile change has unexpected parents');
  const parent = object(commit.parents[0]).sha;
  if (typeof parent !== 'string') throw new Error('invalid QA parent SHA');
  return fileAt(root, LOCKFILE, parent, request);
}

/** Verify an immutable creation commit changed only its importer and added that importer's dependency closure. */
export async function verifyQaCreationLock(root: string, folder: string, sha: string, request: GitHubRequest) {
  const before = lockDocument(await previousLock(root, sha, request)).value;
  const afterText = await fileAt(root, LOCKFILE, sha, request);
  const after = lockDocument(afterText).value;
  if (Object.hasOwn(object(before.importers), folder) || !Object.hasOwn(object(after.importers), folder))
    throw new Error('QA creation lockfile importer does not match the game');
  for (const section of ['packages', 'snapshots']) {
    const old = object(before[section] ?? {});
    const current = object(after[section] ?? {});
    if (Object.entries(old).some(([key, value]) => !isDeepStrictEqual(current[key], value)))
      throw new Error('QA creation lockfile changes existing resolutions');
    before[section] ??= {};
  }
  const manifest = await fileAt(root, `${folder}/package.json`, sha, request);
  if (!scopedLockfile(stringify(before), afterText, folder, manifest))
    throw new Error('QA creation lockfile changes other importers');
}

export async function verifyQaRemovalLock(root: string, folder: string, sha: string, request: GitHubRequest) {
  const before = await previousLock(root, sha, request);
  const after = await fileAt(root, LOCKFILE, sha, request);
  if (removeQaLockImporter(before, folder) !== after) throw new Error('QA cleanup lockfile changes other data');
}
