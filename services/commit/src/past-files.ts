import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

import type { ReviewedFile } from '@ogm/asset-cards/host-grants';
import { isLibraryVendor } from '@ogm/asset-cards/lookup';
import { PRIVATE_CATALOGUE_TILE_MARKER, type PastFinding } from '@ogm/contracts';

import { binaryFile } from './boundary/blob-input.js';
import { personalData } from './boundary/rules/pii.js';
import { explicitSecret, suspectLines, textFile } from './boundary/rules/secret.js';
import { git } from './copy-history.js';
import { excludedFromCopy } from './ops/game-folder.js';
import type { GitHubIdentity } from './types.js';

/** What an old commit may not hold for a copy to get it: the hashes of files that nobody may pass on, and the names of the game's people. */
export type NotForCopies = {
  blocklist: ReadonlySet<string>;
  names: string[];
  /** Files whose addresses, names and random strings somebody has looked at. A key or an asset in them still counts. */
  reviewed: readonly ReviewedFile[];
  /** Whose commits name nobody. */
  studio: GitHubIdentity;
};

type PastFile = { path: string; blob: string; commit: string; locks: Set<string>; beside: boolean };
type Entry = { path: string; blob: string };
type LockedFile = { path?: string; sha256?: string };
type Locked = LockedFile & {
  id?: string;
  source?: string;
  rights?: { redistribution?: string };
  files?: LockedFile[];
};

const LOCKS = ['ogm/assets.lock.json', 'assets.lock.json'];
const KEY_FILE =
  /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)(?:\.[^/]*)?|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]+\.(?:pem|p12|pfx|keystore|jks))$/iu;
/** Lists of hashes, and the packages of ours that a game carries. */
const HASH_LIST = /(?:^|\/)[^/]*(?:[.-]lock\.(?:json|yaml)|\.lock|assets\.inventory\.json)$|^(?:ogm\/)?vendor\//iu;
/** Models, drawings and fonts that are written as text. */
const TEXT_ASSET = /\.(?:svg|gltf|obj|mtl|fbx|dae|ply|stl|usda|bvh|atlas|fnt|bdf|plist)$/iu;
/** Says where the parts of a picture are, when it has the picture's name. */
const ATLAS = /\.(?:json|xml|txt)$/iu;
const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|bmp|tga|ktx2|svg)$/iu;
const LICENSE = /(?:^|\/)(?:licen[cs]es?|copying|notice)(?:[./-]|$)/iu;

async function filesAt(directory: string, commit: string): Promise<Entry[]> {
  const tree = await git(directory, '', ['ls-tree', '-r', '-z', commit]);
  return tree.split('\0').flatMap((line) => {
    const [about, path] = line.split('\t');
    const [, type, blob] = about!.split(' ');
    return type === 'blob' && path !== undefined ? [{ path, blob: blob! }] : [];
  });
}

/** Reads blobs one after the other: all of them together can be gigabytes. */
async function* contentsOf(directory: string, blobs: string[]): AsyncGenerator<[string, Buffer]> {
  if (blobs.length === 0) return;
  const reader = spawn('git', ['cat-file', '--batch', '--buffer'], {
    cwd: directory,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const ended = new Promise((resolve) => reader.on('close', resolve).on('error', resolve));
  reader.stdin.on('error', () => {});
  reader.stdin.end(`${blobs.join('\n')}\n`);
  let waiting: Buffer[] = [];
  let size = 0;
  let next: { blob: string; bytes: number } | undefined;
  let read = 0;
  try {
    for await (const chunk of reader.stdout as AsyncIterable<Buffer>) {
      waiting.push(chunk);
      size += chunk.length;
      if (next && size <= next.bytes) continue;
      let all = Buffer.concat(waiting);
      for (;;) {
        if (!next) {
          const end = all.indexOf('\n');
          if (end < 0) break;
          const [blob, , bytes] = all.toString('utf8', 0, end).split(' ');
          if (bytes === undefined) throw new Error('git cat-file failed: a file of the history is missing');
          next = { blob: blob!, bytes: Number(bytes) };
          all = all.subarray(end + 1);
        }
        if (all.length <= next.bytes) break;
        yield [next.blob, all.subarray(0, next.bytes)];
        read += 1;
        all = all.subarray(next.bytes + 1);
        next = undefined;
      }
      waiting = [all];
      size = all.length;
    }
    await ended;
    if (read !== blobs.length) throw new Error('git cat-file failed: the history was not read to its end');
  } finally {
    reader.kill();
  }
}

/** Every file version that a commit up to `sha` has and a copy of `sha` does not get, whatever its name there. */
async function pastFiles(directory: string, commits: string[], released: ReadonlySet<string>) {
  const past = new Map<string, PastFile>();
  const locks = new Set<string>();
  for (const commit of commits) {
    const entries = await filesAt(directory, commit);
    const lock = LOCKS.map((path) => entries.find((entry) => entry.path === path)?.blob).find(Boolean) ?? '';
    if (lock) locks.add(lock);
    const pictures = new Set(
      entries.flatMap(({ path }) => (PICTURE.test(path) ? [path, path.replace(PICTURE, '')] : [])),
    );
    for (const { path, blob } of entries) {
      if (released.has(blob) && !excludedFromCopy(path)) continue;
      const key = `${path}\0${blob}`;
      const file = past.get(key) ?? { path, blob, commit, locks: new Set<string>(), beside: false };
      file.locks.add(lock);
      file.beside ||= ATLAS.test(path) && pictures.has(path.replace(ATLAS, ''));
      past.set(key, file);
    }
  }
  return { past, locks };
}

/** A path without the folder that a game keeps the studio's files in. */
const inGame = (path: string) => path.replace(/^(?:\.\/)?(?:ogm\/)?/u, '');

/** The hashes that an asset list names, and whether a copy may have the file. `listed` gets the names of the files. */
function readLock(text: string, listed: Set<string>): Map<string, boolean> {
  const allowed = new Map<string, boolean>();
  let assets: Locked[];
  try {
    assets = (JSON.parse(text) as { assets: Locked[] }).assets;
    if (!Array.isArray(assets)) return allowed;
  } catch {
    return allowed;
  }
  for (const { id = '', source = 'vendored', rights, path, sha256, files = [] } of assets) {
    for (const each of [path, ...files.map((file) => file.path)]) if (each) listed.add(inGame(each));
    const free = source !== 'library' && rights?.redistribution === 'free' && !isLibraryVendor(id);
    for (const hash of [sha256, ...files.map((file) => file.sha256)])
      if (hash) allowed.set(hash, free && allowed.get(hash) !== false);
  }
  return allowed;
}

/** GitHub commits a merge that the studio asks it for. */
const GITHUB = 'GitHub <noreply@github.com>';

/** What the commits themselves say, beside their files. */
async function commitFindings(directory: string, sha: string, { names, studio }: NotForCopies): Promise<PastFinding[]> {
  const found = new Map<string, PastFinding>();
  const own = `${studio.name} <${studio.email}>`;
  /* GitHub puts the account's number before the address when it writes the commit itself. */
  const plain = (who = '') => who.replace(/<\d+\+(?=[^<>]+@users\.noreply\.github\.com>$)/u, '<');
  const log = await git(directory, '', ['log', '--reverse', '-z', '--pretty=format:%H%n%an <%ae>%n%cn <%ce>%n%B', sha]);
  for (const entry of log.split('\0')) {
    const [commit = '', author, committer, ...message] = entry.split('\n');
    const text = message.join('\n');
    const report = (key: string, what: PastFinding['what']) => {
      if (!found.has(key)) found.set(key, { path: '', commit, sha256: '', what });
    };
    /* One finding for each person: they can have made hundreds of commits. */
    if (plain(author) !== own) report(`by ${author}`, 'author');
    if (plain(committer) !== own && committer !== GITHUB) report(`by ${committer}`, 'author');
    if (explicitSecret(text)) report(`key ${commit}`, 'key');
    if (personalData(text, names).length) report(`personal ${commit}`, 'personal');
  }
  return [...found.values()];
}

const normal = (text: string) => text.replace(/\s+/gu, ' ').toLowerCase();

/**
 * What the commits up to `sha` hold that a copy of `sha` may not get. The files that the copy gets anyway are not in it:
 * the release was checked. Neither are the hashes of old packages and the names in licence texts.
 */
export async function pastFindings(directory: string, sha: string, lists: NotForCopies): Promise<PastFinding[]> {
  const { blocklist, names, reviewed } = lists;
  const commits = (await git(directory, '', ['rev-list', '--reverse', sha])).split('\n');
  const released = new Set(
    (await filesAt(directory, sha)).filter(({ path }) => !excludedFromCopy(path)).map(({ blob }) => blob),
  );
  const { past, locks } = await pastFiles(directory, commits, released);
  const allowed = new Map<string, Map<string, boolean>>();
  const listed = new Set<string>();
  for await (const [blob, bytes] of contentsOf(directory, [...locks]))
    allowed.set(blob, readLock(bytes.toString(), listed));

  const versions = new Map<string, PastFile[]>();
  for (const file of past.values()) versions.set(file.blob, [...(versions.get(file.blob) ?? []), file]);
  const found = await commitFindings(directory, sha, lists);
  /* Strings that are a finding only while the release lacks them. */
  const gone: { text: string; finding: PastFinding }[] = [];
  for await (const [blob, bytes] of contentsOf(directory, [...versions.keys()])) {
    const hash = createHash('sha256').update(bytes).digest('hex');
    for (const { path, commit, locks: its, beside } of versions.get(blob)!) {
      const finding = (what: PastFinding['what']) => ({ path, commit, sha256: hash, what });
      const report = (what: PastFinding['what']) => found.push(finding(what));
      if (KEY_FILE.test(path)) report('key');
      if (excludedFromCopy(path)) report('excluded');
      const binary = binaryFile(path, bytes);
      const asset = binary || beside || TEXT_ASSET.test(path) || listed.has(inGame(path));
      const rights = [...its].map((lock) => allowed.get(lock)?.get(hash));
      if (blocklist.has(hash) || bytes.includes(PRIVATE_CATALOGUE_TILE_MARKER)) report('asset');
      else if (rights.includes(false) || (asset && !rights.includes(true))) report('asset');
      if (binary) continue;
      const text = bytes.toString();
      if (explicitSecret(text)) report('key');
      if (HASH_LIST.test(path)) continue;
      for (const { what, text: each } of textFile(path) ? suspectLines(text) : [])
        if (what === 'random' || (what === 'assignment' && !/=["']?</u.test(each)))
          gone.push({ text: normal(each), finding: finding(what === 'random' ? 'random' : 'key') });
      if (LICENSE.test(path)) continue;
      for (const each of personalData(text, names)) gone.push({ text: normal(each), finding: finding('personal') });
    }
  }

  const seen = new Set(reviewed.map(({ path, sha256 }) => `${path}\0${sha256}`));
  const open = gone.filter(({ finding: f }) => f.what === 'key' || !seen.has(`${f.path}\0${f.sha256}`));
  const missing = new Set(open.map(({ text }) => text));
  for await (const [, bytes] of missing.size ? contentsOf(directory, [...released]) : []) {
    if (bytes.includes(0)) continue;
    const text = normal(bytes.toString());
    for (const each of missing) if (text.includes(each)) missing.delete(each);
  }
  found.push(...open.filter(({ text }) => missing.has(text)).map(({ finding }) => finding));
  /* Each version of a file is named once for each kind of thing in it. */
  const once = new Map(
    found.reverse().map((each) => [`${each.what} ${each.path} ${each.sha256 || each.commit}`, each]),
  );
  return [...once.values()].reverse();
}
