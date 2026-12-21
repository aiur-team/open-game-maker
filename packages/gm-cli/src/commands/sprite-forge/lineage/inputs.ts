import { BROKER_PRODUCER, loadIndex } from '@ogm/asset-cards';
import { loadIdIndex } from '@ogm/asset-cards/id-lookup';
import { defaultProcessing, type ProvenanceInput } from '@ogm/contracts';
import type { AssetsLock } from '@ogm/contracts/assets';

import { UsageError, type GmContext } from '../../../command.js';

export type InputSpec = { role: ProvenanceInput['role']; id: string; member?: string };

/** `<id>` or `<id>=<member>`, where the member names a non-primary file of the card. */
export function inputSpec(value: string, role: ProvenanceInput['role']): InputSpec {
  const at = value.indexOf('=');
  const id = at < 0 ? value : value.slice(0, at);
  if (!/^t[123]:\S+$/.test(id)) throw new UsageError(`${value} is not a card or lock id`, 'gm assets search <words>');
  return { role, id, ...(at < 0 ? {} : { member: value.slice(at + 1) }) };
}

/**
 * Pin every input to the exact file revision: this game's lock for `t3:` ids, the library card for `t1:`/`t2:`. An id
 * that cannot be found keeps no pin, so registration records it as unresolved instead of the receipt guessing.
 */
export async function pinInputs(
  ctx: GmContext,
  specs: InputSpec[],
  lock: AssetsLock | null,
): Promise<{ inputs: ProvenanceInput[]; missing: string[] }> {
  const missing: string[] = [];
  const cardIds = specs.filter((spec) => !spec.id.startsWith('t3:')).map((spec) => spec.id);
  const index = cardIds.length > 0 && ctx.assetsRoot !== null ? await loadIdIndex(ctx.assetsRoot, cardIds) : null;
  const inputs = specs.map((spec): ProvenanceInput => {
    let files: { path: string; sha256: string; primary?: boolean }[] = [];
    if (spec.id.startsWith('t3:')) {
      const entry = lock?.assets.find((candidate) => candidate.id === spec.id);
      if (entry) files = [{ path: entry.path, sha256: entry.sha256, primary: true }, ...(entry.files ?? [])];
    } else {
      const card = index?.cards.find((candidate) => candidate.id === spec.id);
      files = (card?.source?.files ?? []).map((file) => ({
        path: file.path,
        sha256: file.sha256.replace(/^sha256:/, ''),
        primary: file.role === 'primary',
      }));
    }
    const file =
      spec.member === undefined
        ? (files.find((item) => item.primary) ?? files[0])
        : files.find((item) => item.path === spec.member);
    if (file === undefined) missing.push(spec.member ? `${spec.id}=${spec.member}` : spec.id);
    return { ...spec, ...(file ? { pin: file.sha256 } : {}) };
  });
  return { inputs, missing };
}

/** Every library card file by digest, so a generate2dsprite reference path can be named by the card it came from. */
export async function cardsByDigest(ctx: GmContext): Promise<Map<string, { id: string; member?: string }>> {
  const byDigest = new Map<string, { id: string; member?: string }>();
  if (ctx.assetsRoot === null) return byDigest;
  for (const card of (await loadIndex(ctx.assetsRoot)).cards) {
    const files = card.source?.files ?? [];
    for (const file of files) {
      const digest = file.sha256.replace(/^sha256:/, '');
      if (byDigest.has(digest)) continue;
      byDigest.set(digest, { id: card.id, ...(file.role === 'primary' ? {} : { member: file.path }) });
    }
  }
  return byDigest;
}

/**
 * Why each card may not be handed on (#3217), by the rules the provenance gate applies to the resulting receipt: a
 * reference needs `style-reference`; a model reading it needs `vision-input` too; a `local-only` card stays on this
 * machine. The one scoped exception is the image-mock broker (`mock-broker`), which may take a `style-reference` pack
 * file, local-only included (creator 2026-11-20, broker rule 2026-11-24). It grants the resulting asset nothing: the
 * receipt still lists the card and registration and the gate check it again.
 */
export async function handoffRefusals(
  ctx: GmContext,
  ids: string[],
  options: { route: string; model: boolean },
): Promise<string[]> {
  if (ctx.assetsRoot === null) return ['the asset library is unavailable, so no input can be checked'];
  const index = await loadIdIndex(ctx.assetsRoot, ids);
  const broker = options.route === BROKER_PRODUCER;
  const refusals: string[] = [];
  for (const id of ids) {
    const card = index.cards.find((candidate) => candidate.id === id);
    if (!card || card.status === 'quarantined' || card.status === 'rejected') {
      refusals.push(`${id} is not a usable card in the asset library`);
      continue;
    }
    const uses = card.resolved.rights.uses;
    if (!uses.includes('style-reference')) refusals.push(`${id} rights do not allow style-reference`);
    if (options.model && !broker && !uses.includes('vision-input')) {
      refusals.push(`${id} rights do not allow vision-input on the ${options.route} route`);
    }
    const declared =
      card.rights ?? (card.collection === undefined ? undefined : index.collections[card.collection]?.rights);
    const processing = declared?.processing ?? defaultProcessing(card.resolved.license, card.status);
    if (processing === 'local-only' && options.route !== 'local' && !broker) {
      refusals.push(`${id} is local-only and ${options.route} is not an approved route for it`);
    }
  }
  return refusals;
}
