import { createHash } from 'node:crypto';

import { AssetsLockSchema, isEditorSave, type SavedClash } from '@ogm/contracts';
import { codeCreditsSchema, renderCredits } from '@ogm/contracts/credits';

import { mergeText } from '../merge-text.js';
import type { GameRepository, GitHubRequest } from '../types.js';
import { canonical, designFiles } from './distribute-design.js';
import { changedPaths, excludedFromCopy, type FolderEntry } from './game-folder.js';
import type { InlineEntry, TreeEntry } from './git-data.js';
import { allOf, knownAt, lastShared, newsIn, type Known } from './known-states.js';
import { mergeJson, type Settle } from './merge-json.js';
import { isAssetFile, nameOf, savedItem, stateAt, type State } from './offer-contents.js';

type Target = { request: GitHubRequest; repository: GameRepository };
type States = { known: Known; here: State; offered: State };
export type MergedFiles = {
  /** What changes in the repository's own files. */
  entries: (TreeEntry | InlineEntry)[];
  /** Scenes, presets, fights, assets and, in a takeover, code that both changed. Each is taken as offered, unless it is to be kept. */
  saved: SavedClash[];
  /** Files of code that both changed at the same place, and nobody can choose between. */
  code: string[];
  /** What both had of each other before. */
  known: Known;
  offered: State;
};

/** Whether `ours` stays where both changed the same scene, preset, fight or asset. */
export type Keep = (clash: SavedClash) => boolean;

/** A workflow of somebody else would run with this repository's secrets as soon as its branch is pushed. */
export const isAutomation = (path: string) => path.startsWith('.github/');
/** What a copy and its original give each other. The rest stays as each has it. */
export const travels = (path: string) => !excludedFromCopy(path) && !isAutomation(path);
const isCredits = (path: string) => /^(?:ogm\/)?CREDITS\.md$/u.test(path);
const fact = (entry: FolderEntry | undefined) => entry && `${entry.mode} ${entry.sha}`;
const isPlainFile = (entry: FolderEntry | undefined) => entry?.type === 'blob' && entry.mode !== '120000';

type Entry = FolderEntry | undefined;
type Found = { before: Entry[]; here: Entry; offered: Entry };
function look({ known, here, offered }: States): (path: string) => Found {
  const at = ({ entries }: State) => new Map(entries.map((entry) => [entry.path, entry]));
  const [before, mine, theirs] = [allOf(known).map(at), at(here), at(offered)];
  return (path) => ({
    ...{ before: before.map((entries) => entries.get(path)) },
    ...{ here: mine.get(path), offered: theirs.get(path) },
  });
}

const asOffered = (path: string, entry: FolderEntry | undefined, here: FolderEntry | undefined): TreeEntry =>
  entry
    ? { path, mode: entry.mode, type: entry.type, sha: entry.sha }
    : { path, mode: here!.mode, type: here!.type, sha: null };

/** Scenes, presets and fights are taken or kept as a whole: half of one and half of another is neither's. */
async function mergeSaved(states: States, paths: string[], keep: Keep) {
  const { known, here, offered } = states;
  const since = allOf(known).flatMap((before) => changedPaths(before.entries, here.entries));
  const changedHere = new Set(since.filter(isEditorSave).map(savedItem));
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
      const clash: SavedClash = { kind, id, name, here: change(here), offered: change(offered) };
      saved.push(clash);
      if (keep(clash)) continue;
    }
    for (const path of files) entries.push(asOffered(path, at(path).offered, at(path).here));
  }
  return { entries, saved };
}

/** What the lists of assets of two states differ in. An asset can stand in more than one of them: it is one choice. */
class AssetClashes {
  readonly #found = new Map<string, { here: Set<string>; clash: SavedClash }>();

  settle(path: string, decide?: Keep): Settle {
    return (at, ours, theirs) => {
      const id = 'id' in at ? at.id : `${path}${at.path}`;
      if (decide) return decide(this.#found.get(id)!.clash) ? ours : theirs;
      const change = (value: unknown) => (value === undefined ? ('deleted' as const) : ('changed' as const));
      const found = this.#found.get(id) ?? {
        here: new Set<string>(),
        clash: { kind: 'asset' as const, id, name: id, here: 'deleted' as const, offered: 'deleted' as const },
      };
      found.here.add(`${path} ${canonical(ours ?? null)}`);
      const seen = createHash('sha256')
        .update([...found.here].sort().join('\n'))
        .digest('hex');
      const [here, offered] = [change(ours), change(theirs)];
      found.clash = {
        ...{ ...found.clash, seen },
        ...(here === 'changed' ? { here } : {}),
        ...(offered === 'changed' ? { offered } : {}),
      };
      this.#found.set(id, found);
      return ours;
    };
  }

  get all(): SavedClash[] {
    return [...this.#found.values()].map(({ clash }) => clash);
  }
}

/** A file of code, by the `last` state that both have or the maker's `own`; undefined when git can't join it, and `favour` doesn't say whose counts. */
async function joinedCode(
  { known, here: mine, offered: theirs }: States,
  path: string,
  { before, here, offered }: Found,
  { by = 'last', favour }: { by?: keyof Known; favour?: 'ours' | 'theirs' } = {},
) {
  const bases = by === 'last' ? before.slice(0, known.last.length) : before.slice(known.last.length);
  const [base] = bases;
  /* Where they differ there is no one text to compare with. */
  if (new Set(bases.map(fact)).size !== 1) return undefined;
  if (!base || !here || !offered || ![base, here, offered].every(isPlainFile)) return undefined;
  const texts = await Promise.all([known[by][0]!.text(base), mine.text(here), theirs.text(offered)]);
  const content = await mergeText(...(texts as [string, string, string]), favour);
  const mode = here.mode === base.mode ? offered.mode : here.mode;
  return content === undefined ? undefined : { path, mode, type: 'blob' as const, content };
}

/** Whether a file of code still holds all that the copy gave to the original. A line that was put back or changed doesn't. */
async function holdsGiven(states: States, path: string, found: Found): Promise<boolean> {
  const { known, offered } = states;
  const [given, ...more] = found.before.slice(0, known.last.length);
  const own = found.before.slice(known.last.length);
  if (own.every((entry) => [given, ...more].some((last) => fact(last) === fact(entry)))) return true;
  const joined = await joinedCode({ ...states, here: known.last[0]! }, path, { ...found, here: given }, { by: 'own' });
  return joined !== undefined && joined.content === (await offered.text(found.offered!));
}

/** A file that both changed; undefined when git can't join it. */
async function mergeFile(states: States, path: string, found: Found, settle: Settle) {
  const { before, here, offered } = found;
  if (!isAssetFile(path)) return joinedCode(states, path, found);
  if (!here || !offered || ![...before, here, offered].every((entry) => !entry || isPlainFile(entry))) return undefined;
  const were = await Promise.all(before.map((entry, at) => entry && allOf(states.known)[at]!.text(entry)));
  const [ours, theirs] = [await states.here.text(here), await states.offered.text(offered)];
  const mode = here.mode === before[0]?.mode ? offered.mode : here.mode;
  try {
    const parsed = were.map((text) => text && (JSON.parse(text) as unknown));
    const count = states.known.last.length;
    const was = { last: parsed.slice(0, count), own: parsed.slice(count) };
    const content = `${JSON.stringify(mergeJson(was, JSON.parse(ours), JSON.parse(theirs), settle), null, 2)}\n`;
    return { path, mode, type: 'blob' as const, content };
  } catch {
    return undefined;
  }
}

/** A file of code that both changed at the same place, as it is once its maker chose whose counts there. */
async function chosenFile(states: States, path: string, found: Found, keep: Keep) {
  const { here, offered } = found;
  const change = (entry: Entry) => (entry ? 'changed' : 'deleted');
  const seen = createHash('sha256')
    .update(here ? `${here.mode} ${here.sha}` : '')
    .digest('hex');
  const clash: SavedClash = { kind: 'code', id: path, name: path, here: change(here), offered: change(offered), seen };
  const ours = keep(clash);
  /* Only where both changed the same place does one of them count: the rest of both stays. */
  /* By the last state, what the original put back would count as its own and go in beside the maker's choice. */
  const by = ours && states.known.own.length ? 'own' : 'last';
  const joined = await joinedCode(states, path, found, { by, favour: ours ? 'ours' : 'theirs' });
  if (joined) return { clash, entry: joined };
  return ours ? { clash } : { clash, entry: asOffered(path, offered, here) };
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
 * Merges `theirs` into `ours` by the last commit that both have, or by what is `known`, as git does, with the rules of a game (#4912). The
 * design is not in it: its values are merged in the studio, where its makers choose.
 */
export async function mergeFiles(
  { request, repository }: Target,
  {
    ours,
    theirs,
    keep,
    known: given,
    chooseCode,
  }: {
    ours: string;
    theirs: string;
    keep: Keep;
    known?: Known;
    /** Its maker chooses between two states of a file of code. Otherwise such a clash refuses it. */
    chooseCode?: boolean;
  },
): Promise<MergedFiles> {
  const target = { request, repository };
  const shared = async () => knownAt(target, [(await lastShared(target, ours, theirs))!], false);
  const [known, here, offered] = await Promise.all([
    given ?? shared(),
    stateAt(request, repository, ours),
    stateAt(request, repository, theirs),
  ]);
  const states: States = { known, here, offered };
  const design = await Promise.all(
    [here, offered].map(async ({ entries }) => (await designFiles(request, repository, entries)).entries),
  );
  const stays = new Set(design.flat().map(({ path }) => path));
  const changed = newsIn(known, offered).filter((path) => !stays.has(path) && travels(path));
  const { entries: saves, saved } = await mergeSaved(states, changed.filter(isEditorSave), keep);
  const entries: (TreeEntry | InlineEntry)[] = [...saves];
  const code: string[] = [];
  const at = look(states);
  /* An asset that the copy's maker gave away is still theirs to choose. Code is looked at line by line, and credits are written again. */
  const untouched = (path: string, { before, here: mine }: Found) =>
    before
      .slice(0, isAssetFile(path) && !isCredits(path) ? undefined : known.last.length)
      .every((entry) => fact(entry) === fact(mine));
  const clashes = new AssetClashes();
  /* Once to find what both changed, because the same asset can stand in several files. */
  for (const path of changed.filter(isAssetFile)) {
    const found = at(path);
    if (!isCredits(path) && fact(found.here) !== fact(found.offered) && !untouched(path, found))
      await mergeFile(states, path, found, clashes.settle(path));
  }
  for (const path of changed.filter((each) => !isEditorSave(each))) {
    const found = at(path);
    if (fact(found.here) === fact(found.offered)) continue;
    const isCode = !isAssetFile(path) && path !== 'scenery.json';
    if (chooseCode && isCode && !(await holdsGiven(states, path, found))) {
      const { clash, entry } = await chosenFile(states, path, found, keep);
      saved.push(clash);
      if (entry) entries.push(entry);
    } else if (untouched(path, found)) entries.push(asOffered(path, found.offered, found.here));
    /* The studio writes `scenery.json` from the design, and credits from the lock. */
    else if (path !== 'scenery.json' && !isCredits(path)) {
      const merged = await mergeFile(states, path, found, clashes.settle(path, keep));
      if (merged) entries.push(merged);
      else if (chooseCode && !isAssetFile(path)) {
        const { clash, entry } = await chosenFile(states, path, found, keep);
        saved.push(clash);
        if (entry) entries.push(entry);
      } else code.push(path);
    }
  }
  /* A lock that can't be read, or that credits one pack in two ways, is for its makers to put right. */
  const credits = await renderedCredits(states, entries).catch(() => {
    code.push(...entries.map(({ path }) => path).filter((path) => path.endsWith('assets.lock.json')));
    return undefined;
  });
  const written = credits ? [...entries.filter(({ path }) => path !== credits.path), credits] : entries;
  return {
    entries: written,
    saved: [...saved, ...clashes.all],
    code: [...code, ...bothFileAndFolder(states, written)],
    ...{ known, offered },
  };
}
