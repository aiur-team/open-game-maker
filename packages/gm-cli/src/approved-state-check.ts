import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { blobPath } from '@ogm/blob-store';
import type { ApprovedMedia } from '@ogm/contracts';
import type { GateResult } from '@ogm/gm-verify';
import {
  activeApprovals,
  git,
  readApprovals,
  scopeApproval,
  unchangedApprovals,
  verifyCreatorSource,
} from './approved-decisions.js';
import type { GmContext } from './command.js';
import { resolveContainedPath } from './context.js';
import { inventoryGameSlug } from './decision-inventory.js';
import { gameMetadataDir, workspaceRoot } from './outbox.js';
import { captureApprovedState, compareApprovedState } from './look/approved-state-capture.js';
import { writeApprovedStateReceipt } from './look/approved-state-receipt.js';
import { buildFingerprint, verifyLocalBuild } from './look/parity-build.js';
import { cleanHead } from './look/run-provenance.js';
import { sha256 } from './look/scope.js';

type Options = { base?: string; dist?: string; out?: string; screen?: string; ciBuilt?: boolean };
type Result = { problems: string[]; sheets: string[] };
const detail = (error: unknown) => (error instanceof Error ? error.message : String(error));

function baseSha(root: string, requested?: string): string | undefined {
  try {
    return git(root, ['rev-parse', '--verify', '--end-of-options', `${requested ?? 'origin/main'}^{commit}`]).trim();
  } catch {
    if (requested) throw new Error(`cannot resolve approval gate base ${requested}`);
    return undefined;
  }
}

async function savedBlob(ctx: GmContext, hash: `sha256:${string}`): Promise<Buffer> {
  if (!ctx.blobRoot) throw new Error('set OGM_BLOB_ROOT to read the preserved approval evidence');
  const bytes = await readFile(blobPath(ctx.blobRoot, hash)).catch(() => undefined);
  if (!bytes || `sha256:${sha256(bytes)}` !== hash)
    throw new Error(`preserved approval evidence ${hash} is missing or corrupt; restore it from the blob store backup`);
  return bytes;
}

async function preserveMedia(ctx: GmContext, root: string, game: string, media: ApprovedMedia): Promise<void> {
  if (media.source) {
    const path = relative(root, join(game, media.source));
    const original = execFileSync('git', ['show', `${media.head}:${path}`], {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (sha256(original) !== media.sha256) throw new Error(`original does not match ${media.head}:${path}`);
  } else {
    await savedBlob(ctx, `sha256:${media.sha256}`);
  }
}

async function verifyCurrentMedia(dist: string, media: ApprovedMedia): Promise<void> {
  if (media.kind === 'trailer' && media.path !== 'media/trailer-landscape.mp4')
    throw new Error('trailer lock must name the published trailer at media/trailer-landscape.mp4');
  if (media.slot === 'thumbnail' && media.path !== 'media/thumbnail.png')
    throw new Error('thumbnail lock must name the published thumbnail at media/thumbnail.png');
  const aspect =
    media.slot === 'loading-landscape' ? 'landscape' : media.slot === 'loading-portrait' ? 'portrait' : null;
  if (media.kind === 'logo' || aspect) {
    const manifest = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8')) as {
      logo?: string;
      logoInArt?: boolean;
      loading?: { landscape?: string; portrait?: string };
    };
    const selected = aspect ? manifest.loading?.[aspect] : manifest.logoInArt ? undefined : manifest.logo;
    if (selected !== media.path)
      throw new Error(`the build no longer uses ${media.path} in the approved ${media.slot ?? 'logo'} slot`);
  }
  const path = await resolveContainedPath(dist, join(dist, media.path)).catch(() => null);
  if (!path || sha256(await readFile(path)) !== media.sha256)
    throw new Error(
      `build media ${media.path} differs from the approved original; restore it or record Kevin's new request`,
    );
}

/** The local command captures its built game. Game CI passes the trusted base and the dist it just built. */
export async function checkApprovedState(
  ctx: GmContext,
  game: string,
  options: Options = {},
  capture = captureApprovedState,
  verifySource = verifyCreatorSource,
  verifyBuild = verifyLocalBuild,
): Promise<Result> {
  const result: Result = { problems: [], sheets: [] };
  try {
    let root: string;
    try {
      root = workspaceRoot(ctx.cwd, {});
    } catch (error) {
      if (options.base || options.screen) throw error;
      return result;
    }
    if (game === root) game = gameMetadataDir(game, root);
    const current = readApprovals(root, game);
    const base = baseSha(root, options.base);
    const previous = base ? readApprovals(root, game, base) : [];
    unchangedApprovals(previous, current);
    if (!current.length && !options.screen) return result;
    const active = activeApprovals(current);
    const candidateHead = git(root, ['rev-parse', 'HEAD']).trim();
    const slug = inventoryGameSlug(root, game);
    const dist = resolve(game, options.dist ?? 'dist');
    const out = resolve(game, options.out ?? 'look/approved-state');
    const known = new Set(previous.map(({ id }) => id));
    const changed = base ? git(root, ['diff', '--no-renames', '--name-only', '-z', base, '--']).split('\0') : [];
    for (const record of current.filter(({ id }) => !known.has(id))) {
      const savedHead = (record.approved_state ?? record.approved_media)!.head;
      try {
        git(root, ['merge-base', '--is-ancestor', savedHead, 'HEAD']);
      } catch {
        throw new Error(`approval ${record.id} names a head that is missing from the current history`);
      }
      const replaces = record.approved_state?.replaces ?? record.approved_media?.replaces;
      verifySource(
        record,
        current.find(({ id }) => id === replaces),
      );
      if (record.approved_state?.clip) await savedBlob(ctx, record.approved_state.clip);
      if (record.approved_media) await preserveMedia(ctx, root, game, record.approved_media);
    }
    if (options.screen && !active.some(({ approved_state }) => approved_state?.screen === options.screen))
      throw new Error(`no approval recorded for screen ${options.screen}`);
    let proof: Awaited<ReturnType<typeof verifyLocalBuild>> | undefined;
    for (const record of active) {
      const state = record.approved_state;
      try {
        if (record.approved_media) await verifyCurrentMedia(dist, record.approved_media);
        if (!state || (options.screen && state.screen !== options.screen)) continue;
        if (base && !options.screen && known.has(record.id) && !scopeApproval(root, game, changed, record)) continue;
        if (!options.ciBuilt && cleanHead(root) === candidateHead) {
          proof ??= await verifyBuild(root, game, dist, candidateHead);
          if (!proof.fingerprint) throw new Error(`candidate build verification failed: ${proof.error}`);
        }
        const baseline = await savedBlob(ctx, state.still);
        const rendered = await capture(ctx, dist, slug, state);
        const multiple = active.some(
          ({ id, approved_state: other }) =>
            id !== record.id && other?.screen === state.screen && other.viewport === state.viewport,
        );
        const suffix = multiple ? `-${sha256(record.id).slice(0, 10)}` : '';
        const comparison = await compareApprovedState(baseline, rendered, state, out, suffix);
        result.problems.push(...comparison.problems);
        result.sheets.push(comparison.sheet);
        await writeApprovedStateReceipt(comparison.sheet, {
          screen: state.screen,
          decision: record.id,
          approvedHead: state.head,
          approvedStill: state.still,
          approvalSource: record.answer_source!,
          elements: state.elements.map(({ id }) => id),
          candidateHead,
          passed:
            !options.ciBuilt &&
            !!proof?.fingerprint &&
            cleanHead(root) === candidateHead &&
            buildFingerprint(dist) === proof.fingerprint &&
            comparison.problems.length === 0,
        });
      } catch (error) {
        result.problems.push(`${record.id}: ${detail(error)}`);
      }
    }
  } catch (error) {
    result.problems.push(detail(error));
  }
  return result;
}

export async function withApprovedState(
  ctx: GmContext,
  game: string,
  gate: GateResult,
  base?: string,
): Promise<GateResult> {
  const approved = await checkApprovedState(ctx, game, { base });
  if (!ctx.json) approved.sheets.forEach((sheet) => ctx.out(`approved-state comparison ${sheet}`));
  const checks = approved.problems.map((detail) => ({ id: 'approved-state' as const, ok: false, detail }));
  return { ...gate, ok: gate.ok && !checks.length, checks: [...gate.checks, ...checks] };
}
