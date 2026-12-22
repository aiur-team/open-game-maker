import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CreatorDecision } from '@ogm/contracts';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { inventoryCandidates, inventoryGameSlug, mergeInventory } from './decision-inventory.js';
import { committedOverlayDirectory } from './publish-overlay.js';

export type Approval = Pick<
  CreatorDecision,
  'id' | 'ticket' | 'answer' | 'answer_source' | 'answered_at' | 'approved_state' | 'approved_media'
>;

export function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function approvals(text: string, file: string): Approval[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error(`${file} is not a decision array`);
  return data.flatMap((entry: Record<string, unknown> | null) => {
    if (!entry || typeof entry !== 'object' || (!('approved_state' in entry) && !('approved_media' in entry)))
      return [];
    const decision = CreatorDecision.safeParse(entry);
    if (!decision.success)
      throw new Error(`${file}: invalid approval record ${String(entry.id)}: ${decision.error.message}`);
    const { id, ticket, answer, answer_source, answered_at, approved_state, approved_media } = decision.data;
    return [{ id, ticket, answer, answer_source, answered_at, approved_state, approved_media }];
  });
}

export function readApprovals(root: string, game: string, sha?: string): Approval[] {
  const rootGame = game === root || game === join(root, 'ogm');
  const overlay =
    rootGame &&
    (sha ? committedOverlayDirectory((args) => git(root, args), sha, '') === 'ogm' : Boolean(overlayDirectory(root)));
  const paths = overlay ? ['ogm/docs/decisions.json'] : inventoryCandidates(inventoryGameSlug(root, game));
  if (rootGame && !overlay) paths[0] = 'docs/decisions.json';
  const read = (file: string) => {
    if (sha && git(root, ['ls-tree', sha, '--', file])) return approvals(git(root, ['show', `${sha}:${file}`]), file);
    if (!sha && existsSync(join(root, file))) return approvals(readFileSync(join(root, file), 'utf8'), file);
    return [];
  };
  const result = mergeInventory(read(paths[0]!), paths[1] === undefined ? [] : read(paths[1]));
  if (new Set(result.map(({ id }) => id)).size !== result.length) throw new Error('duplicate approval decision id');
  return result;
}

export function unchangedApprovals(base: Approval[], current: Approval[]): void {
  const now = new Map(current.map((entry) => [entry.id, entry]));
  for (const record of base) {
    if (!isDeepStrictEqual(now.get(record.id), record))
      throw new Error(
        `approval ${record.id} changed or disappeared. Keep it and append a creator-sourced decision to replace it`,
      );
  }
}

function target(entry: Approval): string {
  const { approved_state: state, approved_media: media } = entry;
  if (state)
    return `screen:${state.screen}:${state.viewport}:${state.scenario}:${state.seed ?? ''}:${state.settle_ms ?? 0}`;
  return media!.kind === 'image' ? `image:${media!.slot ?? media!.path}` : media!.kind;
}

export function activeApprovals(records: Approval[]): Approval[] {
  const byId = new Map(records.map((entry) => [entry.id, entry]));
  const replaced = new Set<string>();
  for (const entry of records) {
    const id = entry.approved_state?.replaces ?? entry.approved_media?.replaces;
    if (!id) continue;
    const prior = byId.get(id);
    if (
      !prior ||
      replaced.has(id) ||
      target(prior) !== target(entry) ||
      prior.answer_source === entry.answer_source ||
      Date.parse(entry.answered_at!) <= Date.parse(prior.answered_at!)
    )
      throw new Error(`approval ${entry.id} needs a new creator decision for the same target as ${id}`);
    if (prior.approved_state) {
      const names = new Set(entry.approved_state!.elements.map(({ id }) => id));
      if (prior.approved_state.elements.some(({ id }) => !names.has(id)))
        throw new Error(`approval ${entry.id} drops approved elements from ${id}; include every earlier element`);
    }
    replaced.add(id);
  }
  const active = records.filter(({ id }) => !replaced.has(id));
  if (new Set(active.map(target)).size !== active.length)
    throw new Error('multiple approvals cover the same target. Link a replacement to the previous decision');
  return active;
}

export function scopeApproval(root: string, game: string, changed: string[], record: Approval, sha?: string): boolean {
  const rootGame = game === root || game === join(root, 'ogm');
  const overlay =
    rootGame &&
    (sha ? committedOverlayDirectory((args) => git(root, args), sha, '') === 'ogm' : Boolean(overlayDirectory(root)));
  const prefix = overlay ? 'ogm' : relative(root, game);
  return changed.some((path) => {
    // A fork owns its whole upstream game. Any change outside the OGM layer can affect the locked state.
    if (overlay && path && !path.startsWith('ogm/')) return true;
    if (rootGame && path === 'ogm/gm.manifest.json') return true;
    if (overlay && /^ogm\/(?:vendor\/|package\.json$|pnpm-lock\.yaml$|tsconfig[^/]*\.json$|source\.json$)/u.test(path))
      return true;
    if (
      /^(?:packages\/|vendor\/|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|package\.json$|tsconfig[^/]*\.json$)/u.test(path)
    )
      return true;
    const local = prefix ? (path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : '') : path;
    return (
      /^(?:(?:src|assets|source-assets|public|scenarios|styles|design)\/|(?:[\w-]+\.config\.|index\.html$|(?:assets\.lock|gm\.lock|gm\.manifest|manifest)\.json$))/u.test(
        local,
      ) ||
      (!!local && record.approved_state!.paths.some((tracked) => local === tracked || local.startsWith(`${tracked}/`)))
    );
  });
}

type SourceMessage = { user?: { login?: unknown }; body?: unknown; issue_url?: unknown; created_at?: unknown };

/** Require positive, targeted words. A picked verdict without a quote naming what it covers needs review. */
export function quoteAuthorizesApproval(record: Approval, prior?: Approval): boolean {
  const state = record.approved_state;
  const media = record.approved_media;
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/['’]/gu, '')
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
  const sentences = ((record.answer ?? '').match(/[^.!?\n]+[.!?]?/gu) ?? [])
    .filter((sentence) => !sentence.endsWith('?'))
    .map(normalize)
    .filter(Boolean);
  const action = prior
    ? /(?:^|\b(?:please|lets|i want you to|id like you to|we need to|we should) )(?:replace|swap|redo|re cut|recut|change|refresh|update)\b/u
    : /\b(?:approve[ds]?|like|love|keep|good|better|use|works|yes|here is)\b/u;
  const refusal =
    /\b(?:no|not|dont|isnt|wasnt|didnt|cant|cannot|never|needs? changes?|remove|lost|missing|broken|regression|worse)\b/u;
  const authorized = (name: string) => {
    const exact = ` ${normalize(name)} `;
    return sentences.some(
      (sentence) => ` ${sentence} `.includes(exact) && action.test(sentence) && !refusal.test(sentence),
    );
  };
  if (state) return authorized(state.screen) || state.elements.every(({ id }) => authorized(id));
  return !!media && authorized(media.slot ?? media.kind);
}

/** A relay can quote a short review pick when its line binds the pick to the exact approved item and head. */
export function relayAuthorizesApproval(text: string, record: Approval, prior?: Approval): boolean {
  const [title, ...lines] = text.split('\n');
  if (!/^Kevin\b.*\breview (?:page|card|relay)\b/iu.test(title ?? '')) return false;
  const state = record.approved_state;
  const media = record.approved_media;
  const item = state?.screen ?? media?.slot ?? media!.kind;
  const head = (state ?? media)!.head;
  const parts = state ? state.elements.map(({ id }) => id) : [media!.path];
  const names = parts.map((id) => `\`${id}\``).join(', ');
  const label = prior ? 'Replace' : 'Approved';
  const prefix = `- ${label} \`${item}\` at \`${head}\` (${names}): `;
  const quote = record.answer!;
  if (quote.trimEnd().endsWith('?') || /^(?:no|needs changes|not approved|rejected)[.!]?$/iu.test(quote)) return false;
  return lines.some(
    (line) => line.startsWith(prefix) && [`"${quote}"`, `“${quote}”`].includes(line.slice(prefix.length).trim()),
  );
}

/** Use GitHub's author and text to validate a targeted decision before the trusted base adopts it. */
export function verifyCreatorSource(record: Approval, prior?: Approval): void {
  const link =
    /^https:\/\/github\.com\/its-everdred\/(open-game-maker|open-games)\/issues\/([1-9]\d*)(?:#issuecomment-([1-9]\d*))?$/iu.exec(
      record.answer_source ?? '',
    );
  if (!link) throw new Error(`approval ${record.id} needs a creator-authored GitHub issue or comment permalink`);
  const [, repo, issue, comment] = link;
  if (Number(issue) !== record.ticket)
    throw new Error(`approval ${record.id} needs verified creator feedback on ticket #${record.ticket}`);
  const args = [`repos/its-everdred/${repo}/issues/${comment ? `comments/${comment}` : issue}`];
  let source: SourceMessage;
  try {
    source = JSON.parse(
      execFileSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] }),
    );
  } catch {
    throw new Error(`approval ${record.id}: GitHub could not verify its creator source`);
  }
  const quote = record.answer!;
  const text = typeof source.body === 'string' ? source.body.trim().replaceAll('\r\n', '\n') : '';
  const recorded = text === quote || text.split(/\n\s*\n/u).some((paragraph) => paragraph.trim() === quote);
  const direct = recorded && quoteAuthorizesApproval(record, prior);
  const relayed = !!comment && relayAuthorizesApproval(text, record, prior);
  const postedAt = typeof source.created_at === 'string' ? Date.parse(source.created_at) : NaN;
  const recordedAt = Date.parse(record.answered_at!);
  if (
    source.user?.login !== 'its-everdred' ||
    (!direct && !relayed) ||
    /^(?:Executor\b|## Agent Workpad\b|NUC lane claim\b)/iu.test(text) ||
    !Number.isFinite(postedAt) ||
    Math.abs(postedAt - recordedAt) >= 24 * 60 * 60 * 1000 ||
    (prior && postedAt <= Date.parse(prior.answered_at!)) ||
    (comment &&
      String(source.issue_url).toLowerCase() !==
        `https://api.github.com/repos/its-everdred/${repo}/issues/${issue}`.toLowerCase())
  )
    throw new Error(`approval ${record.id}: the linked creator message does not verify the recorded target and answer`);
}
