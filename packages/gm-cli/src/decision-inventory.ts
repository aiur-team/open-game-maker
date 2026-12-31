import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

import { CreatorDecision, DecisionInventory, type DecisionInventory as Inventory } from '@ogm/contracts';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';

import { CommandError, UsageError } from './command.js';
import { AmbiguousGameError, gameDir, gameMetadataDir, hasRootGame, workspaceRoot } from './outbox.js';
import { previewGame } from './preview-game.js';

/** A standalone worker's checkout name can be a ticket number. Its preview claim supplies the local inventory slug. */
export function inventoryGameSlug(root: string, game: string): string {
  const overlay = overlayDirectory(root);
  const overlayGame = overlay !== null && (game === root || game === overlay);
  if (overlayGame || (game === root && hasRootGame(root))) {
    try {
      const context = JSON.parse(readFileSync(join(root, '.gm/context/preview.json'), 'utf8')) as { token?: unknown };
      if (typeof context.token === 'string') return previewGame(root, root, context.token);
    } catch {
      // Local and unscoped checkouts can still resolve their inventory without a preview credential.
    }
  }
  if (overlayGame) {
    try {
      const manifest = JSON.parse(readFileSync(join(overlay, 'gm.manifest.json'), 'utf8')) as { id?: unknown };
      if (typeof manifest.id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(manifest.id)) return manifest.id;
    } catch {
      // An invalid manifest remains the responsibility of the manifest checks.
    }
    return basename(root);
  }
  return basename(game);
}

/** `folder` holds the game's own review files and ledgers. */
export function inventoryPath(cwd: string): { file: string; folder: string; slug: string; rootGame: boolean } {
  const root = workspaceRoot(cwd);
  const game = gameDir(cwd, root);
  const slug = inventoryGameSlug(root, game);
  const rootGame = game === root;
  return { file: inventoryFile(root, slug, rootGame), folder: gameMetadataDir(cwd, root), slug, rootGame };
}

/** A game's inventory paths relative to the instance root, in resolution order: game-local first, then the root. */
export function inventoryCandidates(slug: string): [string, string] {
  return [`games/${slug}/docs/decisions.json`, `docs/${slug}/decisions.json`];
}

/** Resolve a named game's layout; do not silently choose when a root game and a folder game both exist. */
export function namedGameIsRoot(root: string, slug: string): boolean {
  if (overlayDirectory(root)) return true;
  if (!hasRootGame(root)) return false;
  if (existsSync(join(root, '.ogm-build.json'))) return true;
  const folder = join(root, 'games', slug);
  const [local, shared] = inventoryCandidates(slug).map((path) => join(root, path));
  const namedInventory = slug !== '' && (existsSync(local!) || existsSync(shared!));
  const folderGame =
    existsSync(join(folder, 'gm.manifest.json')) ||
    (existsSync(join(folder, 'package.json')) && existsSync(join(folder, 'manifest.json'))) ||
    (existsSync(folder) && namedInventory);
  if (existsSync(join(root, 'package.json'))) {
    if (folderGame) throw new AmbiguousGameError();
    return true;
  }
  return !folderGame && (!namedInventory || slug === basename(root));
}

/** The file `gm decisions` writes: game-local if it exists, else the root path. Gates read both (`inventoryRecords`). */
export function inventoryFile(root: string, slug: string, rootGame?: boolean): string {
  const [local, shared] = inventoryCandidates(slug).map((path) => join(root, path)) as [string, string];
  const standalone = join(root, 'docs', 'decisions.json');
  const overlay = overlayDirectory(root);
  if (overlay) return join(overlay, 'docs', 'decisions.json');
  const isRootGame = rootGame ?? namedGameIsRoot(root, slug);
  if (isRootGame && hasRootGame(root)) return existsSync(standalone) || !existsSync(shared) ? standalone : shared;
  return existsSync(local) ? local : shared;
}

/**
 * The one rule every gate uses (skills/gm-core/references/decision-inventory.md): both files are one inventory. Every
 * game-local entry counts, then each root entry whose id the game-local file lacks.
 */
export function mergeInventory<T>(local: T[], shared: T[]): T[] {
  const id = (entry: T) => (entry as { id?: unknown } | null)?.id;
  const ids = new Set<unknown>(local.map(id).filter((value) => value !== undefined));
  return [...local, ...shared.filter((entry) => !ids.has(id(entry)))];
}

/** The merged inventory read leniently, each entry with the root-relative path that records it. */
export function inventoryRecords(root: string, slug: string, rootGame?: boolean): { entry: unknown; path: string }[] {
  const isRootGame = overlayDirectory(root) !== null || (rootGame ?? namedGameIsRoot(root, slug));
  if (isRootGame && hasRootGame(root)) {
    const file = inventoryFile(root, slug, true);
    if (!existsSync(file)) return [];
    const path = relative(root, file).replaceAll('\\', '/');
    const value = readInventoryJson(file);
    if (!Array.isArray(value)) throw new CommandError(`invalid decision inventory: ${path} is not an array`);
    return value.map((entry: unknown) => ({ entry, path }));
  }
  const [local, shared] = inventoryCandidates(slug).map((path) => {
    const file = join(root, path);
    if (!existsSync(file)) return [];
    const value = readInventoryJson(file);
    if (!Array.isArray(value)) throw new CommandError(`invalid decision inventory: ${path} is not an array`);
    return value.map((entry: unknown) => ({ entry, path, id: (entry as { id?: unknown } | null)?.id }));
  }) as [{ entry: unknown; path: string; id: unknown }[], { entry: unknown; path: string; id: unknown }[]];
  return mergeInventory(local, shared);
}

/**
 * `own` (the writable file, read strictly) plus the valid root entries it lacks. These only add lookups, so a root file
 * the game's PR cannot fix never fails a gate that `own` passes.
 */
export function withSharedEntries(root: string, slug: string, own: Inventory, rootGame?: boolean): Inventory {
  const target = inventoryFile(root, slug, rootGame);
  if (target === join(root, 'docs', 'decisions.json') || target === join(root, 'ogm', 'docs', 'decisions.json'))
    return own;
  const shared = join(root, inventoryCandidates(slug)[1]);
  if (shared === target || !existsSync(shared)) return own;
  try {
    return mergeInventory(
      own,
      readRenderableInventory(shared, () => {}),
    );
  } catch {
    return own;
  }
}

export function readInventory(file: string): Inventory {
  const value = readInventoryJson(file);
  const parsed = DecisionInventory.safeParse(value);
  if (!parsed.success) throw new CommandError(`invalid decision inventory: ${parsed.error.message}`);
  return parsed.data;
}

function readInventoryJson(file: string): unknown {
  if (!existsSync(file)) throw new CommandError(`decision inventory missing: ${file}`);
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new CommandError(
      `cannot read decision inventory ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return value;
}

export function readRenderableInventory(file: string, warn: (message: string) => void): Inventory {
  const value = readInventoryJson(file);
  if (!Array.isArray(value)) throw new CommandError('invalid decision inventory: expected an array');
  const entries: Inventory = [];
  const seen = new Set<string>();
  value.forEach((entry: unknown, index) => {
    const id =
      typeof entry === 'object' && entry !== null && 'id' in entry && typeof entry.id === 'string'
        ? entry.id
        : `index ${index}`;
    const parsed = CreatorDecision.safeParse(entry);
    if (!parsed.success) {
      warn(
        `invalid decision ${id}: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`,
      );
    } else if (seen.has(parsed.data.id)) {
      warn(`invalid decision ${id}: duplicate id`);
    } else {
      seen.add(parsed.data.id);
      entries.push(parsed.data);
    }
  });
  return entries;
}

export function writeInventory(file: string, inventory: Inventory): void {
  const checked = DecisionInventory.parse(inventory);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(checked, null, 2)}\n`);
}

function tableCell(value: string): string {
  return value.replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');
}

export function renderInventory(inventory: Inventory): string {
  const areas = new Map<string, CreatorDecision[]>();
  for (const decision of inventory) areas.set(decision.area, [...(areas.get(decision.area) ?? []), decision]);
  const lines = ['# Creator decisions', ''];
  for (const [area, decisions] of [...areas].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`## ${area}`, '');
    if (
      lines.at(-1) !==
      '| ID | Question | Why | Options | Recommendation | Sources | Status | Answer | Answered | Ticket |'
    )
      lines.push(
        '| ID | Question | Why | Options | Recommendation | Sources | Status | Answer | Answered | Ticket |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      );
    for (const decision of decisions) {
      const options = decision.options
        .map((option) =>
          tableCell(`${option.label}${option.media ? ` (${option.media})` : ` (needs ${option.media_needed})`}`),
        )
        .join('<br>');
      const recommendation = `${decision.recommendation}${typeof decision.recommendation_reason === 'string' ? `: ${decision.recommendation_reason}` : ''}`;
      lines.push(
        `| ${tableCell(decision.id)} | ${tableCell(decision.question)} | ${tableCell(decision.why)} | ${options} | ${tableCell(recommendation)} | ${decision.sources.map(tableCell).join('<br>')} | ${decision.status} | ${tableCell(decision.answer ?? '')} | ${decision.answered_at ?? ''} | ${decision.ticket ?? ''} |`,
      );
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

export function markdownSection(body: string, heading: string): string | null {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = new RegExp(`^##\\s+${escaped}\\s*\\r?\\n`, 'm').exec(body);
  if (!start) return null;
  const remainder = body.slice(start.index + start[0].length);
  const next = remainder.search(/^##\s/m);
  return next < 0 ? remainder : remainder.slice(0, next);
}

export function ticketDecisionIds(body: string): string[] | null {
  const section = markdownSection(body, 'Creator decisions');
  if (section === null) return null;
  return section
    .split(/\r?\n/)
    .map((line) => /^\s*[-*+]\s+(?:\[[ xX]\]\s*)?`?([A-Za-z][A-Za-z0-9_-]*)`?(?:\b|\s|$)/.exec(line)?.[1])
    .filter((id): id is string => id !== undefined && id.toLowerCase() !== 'none');
}

export function entriesForTicket(inventory: Inventory, ticket: string): CreatorDecision[] {
  return inventory.filter((entry) => entry.ticket === Number(ticket));
}

/** The inbox topic `gm decisions raise` gives an inventory area: a one-word area becomes "<area> choice". */
export function areaTopic(area: string): string {
  const words = area.split(/\s+/).filter(Boolean);
  return (words.length === 1 ? `${area} choice` : words.slice(0, 5).join(' ')).slice(0, 80);
}

export function sameText(a: string, b: string): boolean {
  const normal = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
  return normal(a) === normal(b);
}

/** A settled answer and where it is recorded (#2152): an inventory path, an inbox file or a ticket comment link. */
export type AnsweredEntry = {
  id: string;
  area: string;
  question: string;
  answer: string;
  answered_at: string;
  answer_source: string;
};

/** Answered entries read leniently (#2134): one that fails the full schema is still the creator's answer. */
function answeredEntries(records: { entry: unknown; path: string }[]): AnsweredEntry[] {
  const text = (entry: Record<string, unknown>, key: string) => (typeof entry[key] === 'string' ? entry[key] : '');
  return records.flatMap(({ entry: raw, path }) => {
    if (typeof raw !== 'object' || raw === null) return [];
    const entry = raw as Record<string, unknown>;
    if (entry.status !== 'answered') return [];
    return [
      {
        id: text(entry, 'id'),
        area: text(entry, 'area'),
        question: text(entry, 'question'),
        answer: text(entry, 'answer'),
        answered_at: text(entry, 'answered_at'),
        answer_source: text(entry, 'answer_source') || path,
      },
    ];
  });
}

/**
 * What a new Command shares with the game's answered decisions (#2134): `repeats` are the same inventory id or the
 * same question, and are never asked again unless the creator ticked Re-review; `related` share only the inbox topic.
 */
export function answeredOverlap(
  cwd: string,
  ask: { id?: string; topic: string; question: string },
): { repeats: AnsweredEntry[]; related: AnsweredEntry[] } {
  const { slug, rootGame } = inventoryPath(cwd);
  const answered = answeredEntries(inventoryRecords(workspaceRoot(cwd), slug, rootGame));
  const repeats = answered.filter(
    (entry) => (ask.id && entry.id === ask.id) || (entry.question && sameText(entry.question, ask.question)),
  );
  const related = answered.filter(
    (entry) => !repeats.includes(entry) && entry.area && sameText(areaTopic(entry.area), ask.topic),
  );
  return { repeats, related };
}

/** The refusal for asking an answered decision again, naming the answer and the Re-review path. */
export function answeredError(
  entry: Pick<AnsweredEntry, 'id' | 'question'> & {
    answer: string | null;
    answered_at?: string | null;
    answer_source?: string;
  },
): UsageError {
  return new UsageError(
    `decision ${entry.id} ("${entry.question}") is already answered${entry.answered_at ? ` (${entry.answered_at})` : ''}: ${entry.answer ?? ''}${entry.answer_source ? ` [${entry.answer_source}]` : ''}`,
    `use the answer and ask only about new options; only if the creator ticked Re-review, ask again with gm decide --decision ${entry.id} --revisit`,
  );
}
