import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { gameSourcePathOf, SourceManifestSchema, type SourceManifest } from '@ogm/contracts/source-change';
import { Parser } from 'tar';

import { userFile } from '../account/client.js';
import { good } from '../account/tickets.js';
import { CommandError, type GmContext } from '../command.js';
import { gitIn, QUIET } from './copy.js';

/** The app collects the whole game before its first byte. */
const SOURCE_MS = 5 * 60_000;

export type Source = { manifest: SourceManifest; contents: Map<string, Buffer> };

async function unpack(bytes: Buffer): Promise<Map<string, Buffer>> {
  const entries = new Map<string, Buffer>();
  const parser = new Parser({
    onReadEntry: (entry) => {
      const chunks: Buffer[] = [];
      entry.on('data', (chunk) => chunks.push(chunk));
      entry.on('end', () => entries.set(entry.path, Buffer.concat(chunks)));
    },
  });
  await new Promise<void>((resolve, reject) => {
    parser.on('end', () => resolve());
    parser.on('error', reject);
    parser.end(bytes);
  });
  return entries;
}

const gitSha = (bytes: Buffer) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** The game's files on main as the app gives them to the signed-in user, each checked against its git id. */
export async function downloadSource(ctx: GmContext, gameId: string): Promise<Source> {
  const answer = await userFile(ctx, gameSourcePathOf(gameId), SOURCE_MS);
  if (!answer.bytes) return good(answer);
  const broken = new CommandError('the app sent a source that is not whole; run the same command again');
  const entries = await unpack(answer.bytes).catch(() => {
    throw broken;
  });
  const text = entries.get('source.json')?.toString('utf8');
  const manifest = SourceManifestSchema.safeParse(text && JSON.parse(text));
  if (!manifest.success || manifest.data.gameId !== gameId) throw broken;
  const contents = new Map<string, Buffer>();
  for (const { sha, withheld } of manifest.data.files) {
    if (withheld || contents.has(sha)) continue;
    const bytes = entries.get(sha);
    if (!bytes || gitSha(bytes) !== sha) throw broken;
    contents.set(sha, bytes);
  }
  return { manifest: manifest.data, contents };
}

export const withheldPaths = ({ files }: SourceManifest) =>
  files.filter((file) => file.withheld).map(({ path }) => path);

/** Writes the source as a commit of the repository at `root`. */
export function commitSource(
  ctx: GmContext,
  { root, gitDir }: { root: string; gitDir: string },
  { manifest, contents }: Source,
  parent?: string,
): string {
  const git = gitIn(ctx, root, { GIT_INDEX_FILE: join(gitDir, 'ogm-index') });
  const blobs = [...contents.values()].flatMap((bytes) => [
    Buffer.from(`blob\ndata ${bytes.length}\n`),
    bytes,
    Buffer.from('\n'),
  ]);
  git.bytes(['fast-import', '--quiet', '--done'], Buffer.concat([...blobs, Buffer.from('done\n')]));
  git.bytes(['read-tree', '--empty']);
  const lines = manifest.files
    .filter((file) => !file.withheld)
    .map(({ mode, sha, path }) => `${mode} ${sha}\t${path}\0`);
  git.bytes(['update-index', '-z', '--index-info'], lines.join(''));
  /* Git leaves out a path that leads out of the folder or into .git, and still ends well. */
  const taken = git.bytes(['ls-files', '-z']).toString('utf8').split('\0').length - 1;
  if (taken !== lines.length) throw new CommandError('the app sent a source with paths that git does not take');
  const message = `Source of ${manifest.slug} at ${manifest.commit}`;
  const tree = git.text(['write-tree']);
  return git.text([...QUIET, 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message]);
}
