import { AssetsLockSchema, isEditorSave, type SavedClash } from '@ogm/contracts';
import { codeCreditsSchema, renderCredits } from '@ogm/contracts/credits';

import { mergeText } from '../merge-text.js';
import type { GameRepository, GitHubRequest } from '../types.js';
import { designFiles } from './distribute-design.js';
import { changedPaths, excludedFromCopy, type FolderEntry } from './game-folder.js';
import type { InlineEntry, TreeEntry } from './git-data.js';
import { mergeJson } from './merge-json.js';
import { isAssetFile, nameOf, savedItem, stateAt, type State } from './offer-contents.js';

type Target = { request: GitHubRequest; repository: GameRepository };
type States = { before: State; here: State; offered: State };
export type MergedFiles = {
  /** What changes in the repository's own files. */
  entries: (TreeEntry | InlineEntry)[];
  /** Scenes, presets and fights that both changed. Each is taken as offered, unless it is to be kept. */
  saved: SavedClash[];
  /** Files of code that both changed at the same place. */
  code: string[];
  /** The last state that both have. */
  before: State;
  offered: State;
};

/** The clashes where `ours` stays, as `scene/<id>`. */
export type Keep = readonly string[] | 'all';

/** A workflow of somebody else would run with this repository's secrets as soon as its branch is pushed. */
export const isAutomation = (path: string) => path.startsWith('.github/');
/** What a copy and its original give each other. The rest stays as each has it. */
export const travels = (path: string) => !excludedFromCopy(path) && !isAutomation(path);
const isCredits = (path: string) => /^(?:ogm\/)?CREDITS\.md$/u.test(path);
const isPlainFile = (entry: FolderEntry | undefined) => entry?.type === 'blob' && entry.mode !== '120000';

function look({ before, here, offered }: States) {
  const maps = [before, here, offered].map(({ entries }) => new Map(entries.map((entry) => [entry.path, entry])));
  return (path: string) => maps.map((map) => map.get(path)) as (FolderEntry | undefined)[];
}

const asOffered = (path: string, entry: FolderEntry | undefined, here: FolderEntry | undefined): TreeEntry =>
  entry
    ? { path, mode: entry.mode, type: entry.type, sha: entry.sha }
    : { path, mode: here!.mode, type: here!.type, sha: null };

/** Scenes, presets and fights are taken or kept as a whole: half of one and half of another is neither's. */
async function mergeSaved(states: States, paths: string[], keep: Keep) {
  const { before, here, offered } = states;
  const changedHere = new Set(changedPaths(before.entries, here.entries).filter(isEditorSave).map(savedItem));
  const differs = changedPaths(here.entries, offered.entries).filter(isEditorSave);
  const entries: TreeEntry[] = [];
  const saved: SavedClash[] = [];
  const at = look(states);
  for (const item of [...new Set(paths.map((path) => savedItem(path)!))].sort()) {
    const files = differs.filter((path) => savedItem(path) === item);
    if (files.length === 0) continue;
    if (changedHere.has(item)) {
      const [kind, id] = item.split('/') as [SavedClash['kind'], string];
      const has = (state: State) => state.entries.some(({ path }) => isEditorSave(path) && savedItem(path) === item);
      const change = (state: State) => (has(state) ? 'changed' : 'deleted');
      const name = await nameOf(has(here) ? here : offered, kind, id);
      saved.push({ kind, id, name, here: change(here), offered: change(offered) });
      if (keep === 'all' || keep.includes(item)) continue;
    }
    for (const path of files) entries.push(asOffered(path, at(path)[2], at(path)[1]));
  }
  return { entries, saved };
}

/** A file that both changed; undefined when git can't join it. */
async function mergeFile(states: States, path: string, found: (FolderEntry | undefined)[]) {
  const [base, here, offered] = found;
  const asset = isAssetFile(path);
  if ((!asset && !base) || !here || !offered || !found.every((entry) => !entry || isPlainFile(entry))) return undefined;
  const texts = [base && states.before.text(base), states.here.text(here), states.offered.text(offered)];
  const [was, ours, theirs] = await Promise.all(texts);
  const mode = here.mode === base?.mode ? offered.mode : here.mode;
  if (!asset) {
    const content = await mergeText(was!, ours!, theirs!);
    return content === undefined ? undefined : { path, mode, type: 'blob' as const, content };
  }
  try {
    const [from, mine, other] = [was, ours, theirs].map((text) => text && (JSON.parse(text) as unknown));
    const content = `${JSON.stringify(mergeJson(from, mine, other), null, 2)}\n`;
    return { path, mode, type: 'blob' as const, content };
  } catch {
    return undefined;
  }
}

/** The credits follow from the lock, so they are written again when the lock was joined from two. */
async function renderedCredits(
  { here }: States,
  entries: (TreeEntry | InlineEntry)[],
): Promise<InlineEntry | undefined> {
  const lock = entries.find(({ path }) => /^(?:ogm\/)?assets\.lock\.json$/u.test(path));
  if (!lock || !('content' in lock)) return undefined;
  const folder = lock.path.slice(0, -'assets.lock.json'.length);
  const codePath = `${folder}code-credits.json`;
  const joined = entries.find(({ path }) => path === codePath);
  const entry = here.entries.find(({ path }) => path === codePath);
  const code = joined && 'content' in joined ? joined.content : entry && (await here.text(entry));
  const content = renderCredits(
    AssetsLockSchema.parse(JSON.parse(lock.content)),
    code ? codeCreditsSchema.parse(JSON.parse(code)) : [],
  );
  return { path: `${folder}CREDITS.md`, mode: '100644', type: 'blob', content };
}

/** Paths that would be a file and a folder at once. */
function bothFileAndFolder({ here }: States, entries: (TreeEntry | InlineEntry)[]): string[] {
  const after = new Set(here.entries.map(({ path }) => path));
  for (const entry of entries)
    if ('sha' in entry && entry.sha === null) after.delete(entry.path);
    else after.add(entry.path);
  const folders = [...after].flatMap((path) => path.split('/').map((_, at, parts) => parts.slice(0, at).join('/')));
  return [...new Set(folders)].filter((path) => after.has(path));
}

/**
 * Merges `theirs` into `ours` by the last commit that both have, as git does, with the rules of a game (#4912). The
 * design is not in it: its values are merged in the studio, where its makers choose.
 */
export async function mergeFiles(
  { request, repository }: Target,
  { ours, theirs, keep = [] }: { ours: string; theirs: string; keep?: Keep },
): Promise<MergedFiles> {
  const at = { owner: repository.owner, repo: repository.name, basehead: `${ours}...${theirs}`, per_page: 1 };
  const route = 'GET /repos/{owner}/{repo}/compare/{basehead}';
  const { data } = await request<{ merge_base_commit: { sha: string } }>(route, at);
  const [before, here, offered] = await Promise.all(
    [data.merge_base_commit.sha, ours, theirs].map((sha) => stateAt(request, repository, sha)),
  );
  const states: States = { before: before!, here: here!, offered: offered! };
  const design = await Promise.all(
    [here!, offered!].map(async ({ entries }) => (await designFiles(request, repository, entries)).entries),
  );
  const stays = new Set(design.flat().map(({ path }) => path));
  const changed = changedPaths(states.before.entries, states.offered.entries).filter(
    (path) => !stays.has(path) && travels(path),
  );
  const { entries: saves, saved } = await mergeSaved(states, changed.filter(isEditorSave), keep);
  const entries: (TreeEntry | InlineEntry)[] = [...saves];
  const code: string[] = [];
  const fact = (entry: FolderEntry | undefined) => entry && `${entry.mode} ${entry.sha}`;
  for (const path of changed.filter((each) => !isEditorSave(each))) {
    const found = look(states)(path);
    const [was, mine, other] = found.map(fact);
    if (mine === other) continue;
    if (mine === was) entries.push(asOffered(path, found[2], found[1]));
    /* The studio writes `scenery.json` from the design, and credits from the lock. */
    else if (path !== 'scenery.json' && !isCredits(path)) {
      const merged = await mergeFile(states, path, found);
      if (merged) entries.push(merged);
      else code.push(path);
    }
  }
  /* A lock that can't be read, or that credits one pack in two ways, is for its makers to put right. */
  const credits = await renderedCredits(states, entries).catch(() => {
    code.push(...entries.map(({ path }) => path).filter((path) => path.endsWith('assets.lock.json')));
    return undefined;
  });
  const written = credits ? [...entries.filter(({ path }) => path !== credits.path), credits] : entries;
  const clashes = [...code, ...bothFileAndFolder(states, written)];
  return { entries: written, saved, code: clashes, before: states.before, offered: states.offered };
}
