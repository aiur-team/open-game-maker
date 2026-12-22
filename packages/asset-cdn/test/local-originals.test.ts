import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runAssetCdnCli } from '../src/cli.js';
import { FsCdnTarget, publishBuildObjects, R2CdnTarget, type CdnTarget } from '../src/index.js';
import { scratch, sha, writeBuild } from './helpers.js';

/*
 * Kevin, 2026-12-21: "I don't ever want to delete assets thinking that it's saved on Cloudflare. Cloudflare is merely an
 * optimization." The host's files are the originals. A copy on the CDN never lets one be deleted, the CDN's clean-up
 * never touches one, and none is ever read back from the CDN.
 */

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const png = (text: string) => `${sha(Buffer.from(text))}.png`;

/** Every file below `root` with its bytes, without the publish step's own notes. */
async function tree(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && !entry.name.startsWith('.ogm-cdn-'))
      files[path.slice(root.length)] = sha(await readFile(path));
  }
  return files;
}

/** A games root as on the host: a kept build, a collected one, and the blobs that listed games share in `_a`. */
async function host() {
  const dir = await scratch();
  const games = join(dir, 'games');
  const [kept, old] = [join(games, 'g', 'b_kept'), join(games, 'g', 'b_old')];
  await writeBuild(kept, { asset: ['own', 'shared'], code: { 'index.html': '<p>kept</p>' } });
  await writeBuild(old, { asset: ['old'], code: { 'index.html': '<p>old</p>' } });
  await mkdir(join(games, '_a'));
  await rename(join(kept, 'a', png('shared')), join(games, '_a', png('shared')));
  // Card art can sit here without any build's cache plan naming it.
  await writeFile(join(games, '_a', png('card art')), 'card art');
  const db = new DatabaseSync(join(dir, 'ogm.sqlite3'));
  db.exec('CREATE TABLE builds (id TEXT, artifact TEXT, artifact_path TEXT, status TEXT, created_at TEXT)');
  const insert = db.prepare("INSERT INTO builds VALUES (?, ?, ?, 'tested', '2026-11-01T00:00:00Z')");
  insert.run('b_kept', 'present', kept);
  insert.run('b_old', 'gc', old);
  db.close();
  const clean = (store: string, now: string) =>
    runAssetCdnCli(
      ['gc', '--db', join(dir, 'ogm.sqlite3'), '--target-dir', store, '--ledger', join(dir, 'ledger'), '--apply'],
      new Date(now),
    );
  return { games, kept, old, shared: join(games, '_a'), cdn: join(dir, 'cdn'), clean };
}

afterEach(() => vi.restoreAllMocks());

describe('the host keeps its originals, whatever the CDN holds', () => {
  it('changes no local file when it uploads a build, nor when the CDN already holds all of it', async () => {
    const { games, kept, shared, cdn } = await host();
    const before = await tree(games);
    const store = new FsCdnTarget(cdn);
    expect((await publishBuildObjects(store, kept, shared)).present).toEqual([]);
    expect(await tree(games)).toEqual(before);
    expect((await publishBuildObjects(store, kept, shared)).uploaded).toEqual([]);
    expect(await tree(games)).toEqual(before);
  });

  it('deletes only copies when it cleans up the CDN', async () => {
    const { games, kept, old, shared, cdn, clean } = await host();
    vi.spyOn(console, 'log').mockReturnValue();
    const store = new FsCdnTarget(cdn);
    await publishBuildObjects(store, kept, shared);
    await publishBuildObjects(store, old, shared);
    const before = await tree(games);
    expect(await clean(cdn, '2026-12-01T00:00:00Z')).toBe(0);
    expect(await clean(cdn, '2026-12-20T00:00:00Z')).toBe(0);
    expect([await store.head(png('old')), await store.head(png('own'))]).toEqual([null, expect.anything()]);
    expect(await tree(games)).toEqual(before);
  });

  it('refuses to clean up a folder of originals that is named as the CDN by mistake', async () => {
    const { games, kept, shared, clean } = await host();
    vi.spyOn(console, 'log').mockReturnValue();
    const error = vi.spyOn(console, 'error').mockReturnValue();
    const before = await tree(games);
    // Even after a publish wrote to it: its names look exactly like the CDN's.
    await publishBuildObjects(new FsCdnTarget(shared), kept, shared);
    await clean(shared, '2026-12-01T00:00:00Z');
    expect(await clean(shared, '2026-12-20T00:00:00Z')).toBe(1);
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining('nothing deleted'));
    expect(await tree(games)).toMatchObject(before);
  });

  it('fails on a missing original instead of reading it back from the CDN', async () => {
    const { games, kept, shared, cdn } = await host();
    const store = new FsCdnTarget(cdn);
    await publishBuildObjects(store, kept, shared);
    for (const original of [join(kept, 'a', png('own')), join(shared, png('shared')), join(kept, 'index.html')]) {
      const bytes = await readFile(original);
      await rm(original);
      const before = await tree(games);
      await expect(publishBuildObjects(store, kept, shared)).rejects.toMatchObject({ code: 'object_file_missing' });
      expect(await tree(games)).toEqual(before);
      await writeFile(original, bytes);
    }
  });

  it('has no way to download an object: a store only takes, checks, lists and deletes copies', async () => {
    const methods = (store: { prototype: CdnTarget }) =>
      Object.getOwnPropertyNames(store.prototype).filter((name) => !['constructor', 'request'].includes(name));
    expect(methods(FsCdnTarget).sort()).toEqual(['delete', 'head', 'list', 'put']);
    expect(methods(R2CdnTarget).sort()).toEqual(['delete', 'head', 'list', 'put']);

    const { kept, shared } = await host();
    const held = new Map<string, Uint8Array>();
    const asked: string[] = [];
    const r2 = new R2CdnTarget({
      accountId: 'account',
      bucket: 'bucket',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
      fetch: async (input, init) => {
        const key = new URL(String(input)).pathname.split('/')[2]!;
        asked.push(init!.method!);
        if (init!.method === 'PUT') held.set(key, init!.body as Uint8Array);
        const bytes = held.get(key);
        if (!bytes) return new Response(null, { status: 404 });
        const headers = { 'content-length': String(bytes.length), 'x-amz-meta-sha256': sha(Buffer.from(bytes)) };
        return new Response(null, { headers });
      },
    });
    await publishBuildObjects(r2, kept, shared);
    await publishBuildObjects(r2, kept, shared);
    expect([...new Set(asked)].sort()).toEqual(['HEAD', 'PUT']);
  });
});

describe('code that knows the CDN', () => {
  const KNOWS =
    /asset-?cdn|ASSET_CDN|CdnTarget|ogm-cdn-|games-cdn|GAMES_CDN|games-upload|cloudflarestorage|\bwrangler r2\b|\brclone\b/u;
  const DELETES =
    /\b(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync|truncate|truncateSync|rmtree)\(|\bos\.remove\(|\b(?:rm|unlink|shred) +-|\s-delete\b|\brclone\b/u;
  /*
   * How many lines of each such file delete something, and what. A new line here deletes a local file next to code that
   * knows about the CDN: add it only if the file is a temporary one or a CDN copy, never an original.
   */
  const REVIEWED: Record<string, number> = {
    'apps/web/tools/deploy.sh': 6, // the app's own build and staging folders
    'ops/bin/ogm-games-cdn-deploy': 1, // its own scratch folder
    'packages/asset-cdn/src/ledger.ts': 1, // its own temporary file
    'packages/asset-cdn/src/target.ts': 2, // its own temporary file, and a copy in a store it made
  };

  async function sources(folder: string): Promise<string[]> {
    const found: string[] = [];
    for (const entry of await readdir(join(repo, folder), { withFileTypes: true }).catch(() => [])) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!/^(?:node_modules|dist|test|tests|e2e|public|fixtures|vendor)$/u.test(entry.name))
          found.push(...(await sources(path)));
      } else if (
        entry.isFile() &&
        /(?:\.(?:ts|tsx|mjs|js|sh|py|service|timer)|\/[^.]+)$/u.test(path) &&
        !/\.test\./u.test(path)
      )
        found.push(path);
    }
    return found;
  }

  it('deletes no local original', async () => {
    const counts: Record<string, number> = {};
    for (const folder of ['apps/web/src', 'apps/web/tools', 'ops', 'packages', 'scripts', 'services'])
      for (const path of await sources(folder)) {
        const text = await readFile(join(repo, path), 'utf8');
        if (!KNOWS.test(text)) continue;
        const lines = text.split('\n').filter((line) => DELETES.test(line) && !/^\s*(?:#|\/\/|\*)/u.test(line));
        if (lines.length) counts[path] = lines.length;
      }
    expect(Object.keys(counts)).toContain('packages/asset-cdn/src/target.ts');
    for (const [path, count] of Object.entries(counts)) expect([path, count]).toEqual([path, REVIEWED[path] ?? 0]);
  }, 60_000);
});
