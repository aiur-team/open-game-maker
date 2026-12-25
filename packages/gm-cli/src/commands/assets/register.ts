import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readFile, unlink } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { creditForCard, rightsForCard } from '@ogm/asset-cards/lock-entry';
import { loadIdIndex } from '@ogm/asset-cards/id-lookup';
import type { AssetProvenanceReceipt } from '@ogm/contracts';
import type { AssetCredit } from '@ogm/contracts/credits';
import type { LockEntry } from '@ogm/contracts/assets';
import { AssetsLockSchema, assetPhaseSchema } from '@ogm/contracts/assets';

import { putBlob } from '../../blobs.js';
import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { assetFolders } from '../../asset-game-paths.js';
import { requireAssetsRoot, resolveContainedPath } from '../../context.js';
import { renderGameCredits } from '../../credits.js';
import { derivedCredit, derivedLicense } from '../../license-metadata.js';
import { readLock, upsertLock, writeGeneratedText, writeLock } from '../../lock.js';
import { MAX_FILE_BYTES } from '../build/assets/vendored.js';
import { intersectLockRights } from '../../rules.js';
import { MIME } from '../../packs/mime.js';
import { checkOutput, projectReceipt, readReceipt, receiptDigest } from './register/receipt.js';

export function repeated(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return typeof value === 'string' ? [value] : [];
}

async function safeRelativePath(
  from: string,
  files: string,
  input: string,
): Promise<{ absolute: string; relative: string }> {
  const absolute = resolve(from, input);
  const root = resolve(files);
  if (isAbsolute(input) || (absolute !== root && !absolute.startsWith(`${root}${sep}`))) {
    throw new UsageError(
      'registered path must be relative and inside the game repo',
      'gm assets register <path> --made-by-agent',
    );
  }
  const local = relative(root, absolute).replaceAll(sep, '/');
  if (local.split('/').some((part) => part === '..' || part === '.gm' || part === 'node_modules')) {
    throw new UsageError(
      'registered path cannot be under .gm or node_modules',
      'gm assets register <path> --made-by-agent',
    );
  }
  try {
    if ((await lstat(absolute)).isSymbolicLink()) throw new Error('symbolic link');
    const realFile = await resolveContainedPath(root, absolute);
    if (realFile === null || !(await lstat(realFile)).isFile()) throw new Error('not a contained file');
    return { absolute: realFile, relative: local };
  } catch {
    throw new UsageError(
      `${local} is not a regular file inside the game repo`,
      'gm assets register <path> --made-by-agent',
    );
  }
}

async function gameId(cwd: string, flag: unknown): Promise<string> {
  if (typeof flag === 'string') return flag;
  try {
    const doc = JSON.parse(await readFile(join(cwd, '.gm/game.json'), 'utf8')) as { gameId?: string; id?: string };
    const id = doc.gameId ?? doc.id;
    if (id) return id;
  } catch {
    // The actionable usage error below covers a missing or malformed game file.
  }
  throw new UsageError('no game id found in .gm/game.json', 'gm assets register <path> --made-by-agent --game <id>');
}

function idPath(path: string): string {
  const withoutExtension = path.slice(0, path.length - extname(path).length).replace(/^assets\//, '');
  return withoutExtension
    .split('/')
    .map((part) =>
      part
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, ''),
    )
    .filter(Boolean)
    .join('/');
}

async function sourceProjection(ctx: GmContext, from: string[], gameName: string): Promise<SourceProjection> {
  const sourceIds = [...new Set(from)];
  const sourceRights: LockEntry['rights'][] = [];
  const sourceCredits: AssetCredit[] = [];
  let sourceLicenses: string[] = [];
  if (sourceIds.length > 0) {
    const index = await loadIdIndex(requireAssetsRoot(ctx), sourceIds);
    const byId = new Map(index.cards.map((card) => [card.id, card]));
    for (const id of sourceIds) {
      const card = byId.get(id);
      if (!card) throw new UsageError(`unknown source asset ${id}`, 'gm assets why <id>');
      const collection = card.collection === undefined ? undefined : index.collections[card.collection];
      if (!collection) throw new UsageError(`source asset ${id} has no collection`, 'gm assets why <id>');
      const metadata = await creditForCard(requireAssetsRoot(ctx), card, collection);
      if (metadata.credit === undefined) {
        throw new UsageError(`${id} ${metadata.detail ?? 'has no credit metadata'}`, 'gm assets why <id>');
      }
      sourceRights.push(rightsForCard(card, index.collections));
      sourceCredits.push(metadata.credit);
      sourceLicenses.push(card.resolved.license);
    }
  }
  const rights = intersectLockRights(sourceRights);
  if (rights.redistribution === 'none') {
    throw new UsageError('derived source rights prohibit redistribution', `gm assets why ${sourceIds[0]}`);
  }
  sourceLicenses = [...new Set(sourceLicenses)];
  return {
    license: derivedLicense(sourceLicenses),
    rights,
    credit: derivedCredit(gameName, sourceCredits),
    ...(sourceIds.length > 0 ? { derived_from: sourceIds } : {}),
  };
}

type SourceProjection = Pick<LockEntry, 'license' | 'rights' | 'credit' | 'derived_from' | 'meta' | 'provenance'>;

/** How a receipt registration keeps its file and what it may skip; absent for the legacy `--from` path. */
export type ReceiptOptions = {
  /** A receipt file, or the receipt a producer such as `gm assets variant` built in memory. */
  file: string | AssetProvenanceReceipt;
  vendored: boolean;
  license?: string;
  dryRun: boolean;
  /** Refuse instead of registering an unresolved draft, for a producer that verified its inputs first. */
  resolved?: boolean;
};

const loadReceipt = (cwd: string, receipt: ReceiptOptions) =>
  typeof receipt.file === 'string' ? readReceipt(cwd, receipt.file) : Promise.resolve(receipt.file);

/**
 * An identical receipt whose output already moved to the blob store is a no-op, not a missing file. The stored receipt
 * is re-digested rather than trusting the recorded digest, and changed options are refused instead of being ignored.
 */
async function alreadyRegistered(ctx: GmContext, path: string, receipt: ReceiptOptions | undefined, phase: unknown) {
  if (receipt === undefined) return undefined;
  const { metadata, files, from } = assetFolders(ctx.cwd);
  const lock = await readLock(metadata);
  const local = relative(resolve(files), resolve(from, path)).replaceAll(sep, '/');
  const entry = lock?.assets.find((candidate) => candidate.path === local);
  if (entry?.provenance === undefined || entry.source !== 'blob') return undefined;
  const parsed = await loadReceipt(ctx.cwd, receipt);
  if (receiptDigest(entry.provenance.receipt) !== receiptDigest(parsed) || entry.sha256 !== parsed.output.sha256) {
    return undefined;
  }
  const changed =
    receipt.vendored ||
    (receipt.license !== undefined && receipt.license !== entry.license) ||
    (phase !== undefined && phase !== entry.phase);
  if (changed) {
    throw new UsageError(
      `${entry.id} is already registered and its bytes are in the blob store`,
      'restore the file, then register it again with the new options',
    );
  }
  return entry;
}

/** Record a game-repo file as a t3 lock entry and keep its bytes in the blob store or, with `vendored`, the repo. */
export async function registerFile(
  ctx: GmContext,
  path: string,
  from: string[],
  game: unknown,
  phase?: unknown,
  receipt?: ReceiptOptions,
): Promise<string> {
  const parsedPhase = assetPhaseSchema.optional().safeParse(phase);
  if (!parsedPhase.success)
    throw new UsageError('invalid asset phase', 'gm assets register <path> --made-by-agent --phase lazy:<group>');
  const done = await alreadyRegistered(ctx, path, receipt, phase);
  const { metadata, files, from: typedIn, prefix } = assetFolders(ctx.cwd);
  if (done !== undefined && !existsSync(resolve(typedIn, path))) {
    ctx.out(`${done.id} is already registered from this receipt`);
    return done.id;
  }
  const file = await safeRelativePath(typedIn, files, path);
  /* Blob registration removes the file, and a fork's own files are pinned where they are. */
  if (!file.relative.startsWith(prefix) && receipt?.vendored !== true) {
    throw new UsageError(
      `${file.relative} belongs to the upstream project, so it stays in the repository`,
      'gm assets register <path> --receipt <file> --vendored',
    );
  }
  let lock = await readLock(metadata);
  if (lock === null)
    throw new UsageError('no assets.lock.json here', 'gm assets use <id> --family <family> --pov <pov>');
  const gameName = await gameId(files, game);
  const id = `t3:${gameName}/${idPath(file.relative.slice(file.relative.startsWith(prefix) ? prefix.length : 0))}`;
  const taken = lock.assets.find((entry) => entry.id === id && entry.path !== file.relative);
  if (taken) {
    throw new UsageError(
      `${id} already names ${taken.path}`,
      'rename the file so its id differs, e.g. assets/model/door-2.glb',
    );
  }
  const bytes = await readFile(file.absolute);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  let projection: SourceProjection;
  if (receipt === undefined) {
    projection = await sourceProjection(ctx, from, gameName);
  } else {
    const parsed = await loadReceipt(ctx.cwd, receipt);
    checkOutput(parsed, file.relative, sha256);
    projection = await projectReceipt(ctx, parsed, {
      game: gameName,
      id,
      lock,
      ...(receipt.license === undefined ? {} : { license: receipt.license }),
    });
    if (receipt.resolved && projection.provenance?.status === 'unresolved') {
      throw new UsageError(
        `provenance is unresolved: ${projection.provenance.gaps?.[0] ?? 'missing evidence'}`,
        `gm assets why ${id}`,
      );
    }
    if (receipt.vendored) checkVendored(projection, bytes.byteLength);
  }
  const previous = lock.assets.find((entry) => entry.id === id);
  const assetPhase = parsedPhase.data ?? previous?.phase;
  const vendored = receipt?.vendored === true;
  const entry: LockEntry = {
    id,
    ...(assetPhase === undefined ? {} : { phase: assetPhase }),
    sha256,
    source: vendored ? 'vendored' : 'blob',
    path: file.relative,
    ...projection,
    added:
      receipt !== undefined && previous?.sha256 === sha256 ? previous.added : new Date().toISOString().slice(0, 10),
  };
  const next = upsertLock(lock, entry);
  /* Refuse an entry the lock would reject (e.g. unresolved rights in a public game) before any write. */
  const checked = AssetsLockSchema.safeParse(next);
  if (!checked.success) {
    throw new UsageError(
      `assets.lock.json would be invalid: ${checked.error.issues[0]!.message}`,
      `gm assets why ${id}`,
    );
  }
  if (receipt?.dryRun) {
    ctx.out(JSON.stringify(entry, null, 2));
    return id;
  }
  // D-ASSETS-REFERENCE: blob bytes live in the instance blob store; the repo keeps only the lock entry.
  if (!vendored)
    await putBlob(ctx, bytes, sha256, MIME[extname(file.relative).toLowerCase()] ?? 'application/octet-stream');
  lock = next;
  /* The lock is the commit point, so it is written last: a failed credits write leaves nothing registered. */
  await writeGeneratedText(join(metadata, 'CREDITS.md'), renderGameCredits(metadata, lock));
  await writeLock(metadata, lock);
  if (!vendored) await unlink(file.absolute);
  ctx.emit('assets.register', { id, derived_from: projection.derived_from ?? [] });
  if (projection.derived_from?.some((source) => !source.startsWith('t3:'))) {
    ctx.out('Run gm assets inventory and commit assets.inventory.json with this change.');
  }
  return id;
}

/** The repo keeps only freely redistributable, small game-owned files (#3102, #3103); others use the blob store. */
function checkVendored(projection: SourceProjection, bytes: number): void {
  if (projection.rights.redistribution !== 'free') {
    throw new UsageError(
      `rights are ${projection.rights.redistribution}, so the file cannot be vendored into the repo`,
      'drop --vendored to keep the bytes in the blob store',
    );
  }
  if (bytes > MAX_FILE_BYTES) {
    throw new UsageError('vendored assets are limited to 25 MiB per file', 'drop --vendored to use the blob store');
  }
}

export const command: GmCommand = {
  name: 'assets register',
  summary: 'record an agent-made or derived asset in assets.lock.json, keeping its bytes in the blob store or the repo',
  usage:
    '<path> (--made-by-agent [--from <id>...] | --receipt <file> [--vendored] [--license <id>] [--dry-run]) [--game <id>]',
  example: 'assets register art/ui/token.png --receipt token.provenance.json --vendored --game coin-hop',
  flags: {
    'made-by-agent': { type: 'boolean', default: false, help: 'confirm this output was made by an agent' },
    from: { type: 'string', multiple: true, help: 'source asset id; repeat for multiple sources' },
    receipt: { type: 'string', help: 'ogm.asset-provenance/1 receipt describing the output and its inputs' },
    vendored: { type: 'boolean', default: false, help: 'keep the file in the game repo (receipt only)' },
    license: { type: 'string', help: 'declared licence for an original output (receipt only; default MIT)' },
    'dry-run': { type: 'boolean', default: false, help: 'validate and print the lock entry without writing' },
    game: { type: 'string', help: 'game id when .gm/game.json does not exist' },
    phase: { type: 'string', help: 'boot or lazy:<group>' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1)
      throw new UsageError('register needs exactly one path', 'gm assets register <path> --made-by-agent');
    if (typeof flags.receipt === 'string') {
      if (repeated(flags.from).length > 0) {
        throw new UsageError('--from cannot be combined with --receipt', 'list the inputs in the receipt');
      }
      await registerFile(ctx, args[0]!, [], flags.game, flags.phase, {
        file: flags.receipt,
        vendored: flags.vendored === true,
        ...(typeof flags.license === 'string' ? { license: flags.license } : {}),
        dryRun: flags['dry-run'] === true,
      });
      return EXIT.ok;
    }
    if (flags.vendored === true || typeof flags.license === 'string' || flags['dry-run'] === true) {
      throw new UsageError(
        '--vendored, --license and --dry-run need --receipt',
        'gm assets register <path> --receipt <file>',
      );
    }
    if (flags['made-by-agent'] !== true) {
      throw new UsageError('--made-by-agent is required', 'gm assets register <path> --made-by-agent');
    }
    await registerFile(ctx, args[0]!, repeated(flags.from), flags.game, flags.phase);
    return EXIT.ok;
  },
};
